// Everything the USER does to an application: start/cancel/retry, answer a
// human action (approve, done, OTP...), and complete fields by hand.
// Each response is validated against the action's type and the current
// stage, applied, and then the workflow resumes in the background.
const { Application, ApplicationField, HumanAction, Resume, CompanyAccount } = require('../../models');
const { TERMINAL_STAGES, POST_SUBMIT_STAGES } = require('../../models/enums');
const AppError = require('../../utils/AppError');
const sessionManager = require('../browser/sessionManager');
const handoff = require('../browser/humanHandoffService');
const { validatePassword, generatePassword } = require('../browser/passwordRules');
const memory = require('../memory/learnedAnswerService');
const { enterOtp } = require('../account/accountVerificationService');
const { fillField } = require('../browser/formFiller');
const { rescanFields, readinessProblems } = require('../browser/formValidator');
const status = require('./applicationStatusService');
const workflow = require('./applicationWorkflowService');
const { loadOwnedApplication, fillFromUserValue, loadContext, selectedDocuments } = require('./workflowContext');
const { findVerificationLink } = require('../email/confirmationEmailService');

const REGISTRATION_DECISION_KEYS = ['password', 'passwordConfirm', 'profileVisibility', 'jobAlertsOptIn', 'careerUpdatesOptIn', 'termsAcceptance'];

function requireSession(app) {
  const page = sessionManager.getPage(app._id);
  if (!page) throw AppError.conflict('The live browser session is not running. Click Retry to reopen the portal; your answers are kept.', 'SESSION_LOST');
  return page;
}

// Continue the workflow at `stage` (recorded in the stage history) in the background.
async function resumeAt(app, stage, trigger = 'RESUME') {
  const fresh = await Application.findById(app._id);
  await status.setStage(fresh, stage, { resumeStage: null, note: 'Continuing after your response' });
  workflow.run(app._id, trigger);
  return Application.findById(app._id);
}

// ------------------------------------------------------------- lifecycle

async function start(userId, applicationId) {
  const app = await loadOwnedApplication(userId, applicationId);
  if (app.stage !== 'APPLICATION_CREATED') throw AppError.conflict('This application has already started', 'ALREADY_STARTED');
  if (workflow.isRunning(app._id)) throw AppError.conflict('Already running', 'ALREADY_RUNNING');
  workflow.run(app._id, 'START');
  return app;
}

async function cancel(userId, applicationId) {
  const app = await loadOwnedApplication(userId, applicationId);
  if (TERMINAL_STAGES.includes(app.stage)) throw AppError.conflict('This application has already finished', 'ALREADY_FINISHED');
  if (app.submitAttemptedAt) throw AppError.conflict('The application was already sent to the portal and cannot be cancelled here', 'ALREADY_SUBMITTED');
  app.cancelled = true;
  await app.save();
  await handoff.cancelPending(app._id);
  await sessionManager.close(app._id, 'CANCELLED_BY_USER');
  await status.recordError(app, 'CANCELLED_BY_USER');
  return status.setStage(app, 'APPLICATION_FAILED', { previousOutcome: 'FAILED', note: 'Cancelled by you' });
}

// Re-open the portal and continue from the start, keeping every decision the
// user already made (typed values, confirmations, relatives answer...).
async function retry(userId, applicationId) {
  const app = await loadOwnedApplication(userId, applicationId);
  if (app.cancelled) throw AppError.conflict('Cancelled applications cannot be retried', 'CANCELLED');
  if (app.submitAttemptedAt || POST_SUBMIT_STAGES.includes(app.stage)) {
    throw AppError.conflict('This application may already have been submitted. Check the portal\'s application history instead of submitting again.', 'POSSIBLY_SUBMITTED');
  }
  if (workflow.isRunning(app._id)) throw AppError.conflict('Already running', 'ALREADY_RUNNING');
  await handoff.cancelPending(app._id);
  // If the session is still alive and we were waiting on verification, re-check the same step.
  if (app.stage === 'VERIFICATION_EXPIRED' && app.resumeStage && sessionManager.has(app._id)) {
    await status.clearError(app);
    await Application.updateOne({ _id: app._id }, { $set: { 'attempts.verification': 0 } });
    return resumeAt(app, app.resumeStage, 'RETRY');
  }
  await sessionManager.close(app._id, 'RETRY');
  await status.clearError(app);
  await Application.updateOne({ _id: app._id }, { $set: { 'attempts.verification': 0, 'attempts.login': 0, accountVerified: false } });
  await status.setStage(app, 'OPENING_COMPANY_PORTAL', { note: 'Retry requested', previousOutcome: 'FAILED' });
  workflow.run(app._id, 'RETRY');
  return Application.findById(app._id);
}

// ------------------------------------------------------------- human actions

async function respond(userId, actionId, body) {
  const action = await handoff.getPendingAction(userId, actionId);
  const app = await loadOwnedApplication(userId, action.application);
  if (workflow.isRunning(app._id)) throw AppError.conflict('The automation is busy; try again in a moment', 'ALREADY_RUNNING');
  const { decision } = body;
  const resume = app.resumeStage;

  switch (action.type) {
    case 'RESOLVE_ACCOUNT_STATUS': {
      if (!['HAVE_ACCOUNT', 'CREATE_ACCOUNT', 'CONTINUE'].includes(decision)) throw AppError.badRequest('Choose one of the options');
      const accountStatus = decision === 'HAVE_ACCOUNT' ? 'ACCOUNT_EXISTS' : decision === 'CREATE_ACCOUNT' ? 'ACCOUNT_REQUIRED' : app.accountStatus;
      await Application.updateOne({ _id: app._id }, { $set: { accountStatus } });
      await handoff.resolveAction(action, 'COMPLETED', { decision });
      return resumeAt(app, decision === 'CREATE_ACCOUNT' ? 'ACCOUNT_CREATION_REQUIRED' : decision === 'HAVE_ACCOUNT' ? 'ACCOUNT_LOGIN_REQUIRED' : resume || 'CHECKING_ACCOUNT_STATUS');
    }

    case 'APPROVE_REGISTRATION': {
      if (decision === 'REJECT') {
        await handoff.resolveAction(action, 'REJECTED', { approved: false });
        await status.recordError(app, 'CANCELLED_BY_USER', 'Registration was not approved.');
        await sessionManager.close(app._id, 'REGISTRATION_REJECTED');
        return status.setStage(app, 'APPLICATION_FAILED', { previousOutcome: 'FAILED', note: 'Registration not approved' });
      }
      if (decision !== 'APPROVE') throw AppError.badRequest('Approve or reject the registration');
      requireSession(app);
      const rules = action.payload?.passwordRules || {};
      if (!body.password) throw AppError.badRequest('Choose a password or approve the generated one', undefined, 'PASSWORD_REQUIRED');
      const check = validatePassword(body.password, rules);
      if (!check.valid) throw AppError.badRequest("The password does not meet this portal's rules", check.failures.map((m) => ({ path: 'password', message: m })), 'PASSWORD_POLICY_FAILED');
      const choices = action.payload?.choices || {};
      if (choices.termsLabel && body.acceptTerms !== true) throw AppError.badRequest('You need to read and accept the terms to create an account', undefined, 'TERMS_NOT_ACCEPTED');
      if (choices.visibilityOptions?.length && !choices.visibilityOptions.includes(body.profileVisibility)) throw AppError.badRequest('Choose who can see your profile', undefined, 'VISIBILITY_REQUIRED');
      // Required registration fields (other than the decisions above) must be complete.
      const blank = await ApplicationField.find({ application: app._id, phase: 'REGISTRATION', profileKey: { $nin: REGISTRATION_DECISION_KEYS }, required: { $ne: false }, status: { $in: ['NEEDS_USER_INPUT', 'AMBIGUOUS_MAPPING', 'VALIDATION_ERROR', 'UNSUPPORTED_FIELD', 'NEEDS_USER_CONFIRMATION'] }, skippedByUser: false }).lean();
      if (blank.length) throw AppError.badRequest('Complete these registration fields first', blank.map((f) => ({ path: f.label, message: f.reason || 'Required' })), 'REQUIRED_FIELD_MISSING');

      sessionManager.setSecret(app._id, 'portalPassword', body.password); // memory only
      await handoff.resolveAction(action, 'COMPLETED', {
        approved: true,
        profileVisibility: body.profileVisibility || null,
        jobAlertsOptIn: body.jobAlertsOptIn === true,
        careerUpdatesOptIn: body.careerUpdatesOptIn === true,
        acceptTerms: body.acceptTerms === true,
        saveCredentials: body.saveCredentials === true,
        approvedAt: new Date(),
      });
      return resumeAt(app, 'ACCOUNT_SUBMISSION_PENDING');
    }

    case 'SIGN_IN':
    case 'COMPLETE_CHALLENGE':
    case 'EMAIL_VERIFICATION':
    case 'NAVIGATE_TO_FORM': {
      if (decision !== 'DONE') throw AppError.badRequest('Click Done after completing the step in the live browser');
      requireSession(app);
      await handoff.resolveAction(action, 'COMPLETED', { decision: 'DONE' });
      // The resumed step re-checks the page and pauses again if it is not done.
      return resumeAt(app, resume || 'CHECKING_ACCOUNT_STATUS');
    }

    case 'OTP': {
      const page = requireSession(app);
      if (body.otp) {
        await enterOtp(page, body.otp, { fillField }); // used once, never stored
      } else if (decision !== 'DONE') {
        throw AppError.badRequest('Enter the code, or type it in the live browser and click Done');
      }
      await handoff.resolveAction(action, 'COMPLETED', { decision: body.otp ? 'CODE_ENTERED' : 'DONE' });
      await page.waitForLoadState('domcontentloaded').catch(() => {});
      return resumeAt(app, resume || 'CHECKING_ACCOUNT_STATUS');
    }

    case 'CONFIRM_REGISTRATION_OUTCOME': {
      if (action.payload?.outcome === 'PENDING_APPROVAL') {
        if (decision !== 'DONE') throw AppError.badRequest('Click Done once the company has approved your account');
        await handoff.resolveAction(action, 'COMPLETED', { decision });
        return resumeAt(app, 'CHECKING_ACCOUNT_STATUS');
      }
      if (!['SUCCEEDED', 'FAILED'].includes(decision)) throw AppError.badRequest('Tell us whether the account was created');
      const account = app.companyAccount ? await CompanyAccount.findById(app.companyAccount) : null;
      if (decision === 'SUCCEEDED') {
        if (account) await CompanyAccount.updateOne({ _id: account._id }, { $set: { status: 'EXISTS' } });
        await Application.updateOne({ _id: app._id }, { $set: { accountStatus: 'ACCOUNT_EXISTS' } });
        await handoff.resolveAction(action, 'COMPLETED', { decision });
        return resumeAt(app, 'CHECKING_ACCOUNT_STATUS');
      }
      if (account) await CompanyAccount.updateOne({ _id: account._id }, { $set: { status: 'UNKNOWN', registrationSubmittedAt: null } });
      await handoff.resolveAction(action, 'COMPLETED', { decision });
      return resumeAt(app, 'ACCOUNT_CREATION_REQUIRED');
    }

    case 'DUPLICATE_APPLICATION_WARNING': {
      if (decision === 'STOP') {
        await handoff.resolveAction(action, 'COMPLETED', { decision });
        return cancel(userId, app._id);
      }
      if (decision !== 'CONTINUE') throw AppError.badRequest('Choose Continue or Stop');
      await handoff.resolveAction(action, 'COMPLETED', { decision });
      await status.clearError(app);
      return resumeAt(app, resume || 'DETECTING_FORM_FIELDS');
    }

    case 'SELECT_DOCUMENT': {
      if (!body.resumeId) throw AppError.badRequest('Choose a resume');
      const doc = await Resume.findOne({ _id: body.resumeId, user: userId, category: 'RESUME' });
      if (!doc) throw AppError.notFound('Resume');
      await Application.updateOne({ _id: app._id }, { $set: { resume: doc._id } });
      await handoff.resolveAction(action, 'COMPLETED', { resumeId: String(doc._id) });
      return resumeAt(app, resume || 'MAPPING_PROFILE_DATA');
    }

    case 'MANUAL_FIELDS': {
      if (decision !== 'CONTINUE') throw AppError.badRequest('Click Continue when you have finished');
      const page = requireSession(app);
      await rescanFields(page, app._id, 'APPLICATION');
      const problems = await readinessProblems(app._id, 'APPLICATION');
      if (problems.length) {
        await status.recomputeCounts(app._id);
        throw AppError.badRequest(`${problems.length} field(s) still need attention`, problems.slice(0, 20).map((p) => ({ path: `${p.section} › ${p.label}`, message: p.problem })), 'REQUIRED_FIELD_MISSING');
      }
      await handoff.resolveAction(action, 'COMPLETED', { decision });
      return resumeAt(app, 'VALIDATING_APPLICATION');
    }

    case 'APPROVE_SUBMISSION': {
      if (decision === 'REJECT') {
        await handoff.resolveAction(action, 'REJECTED', { approved: false });
        const ctx = await loadContext(app);
        return workflow.pauseForManualInput(ctx, await readinessProblems(app._id, 'APPLICATION'), 'You chose to make changes before submitting.');
      }
      if (decision !== 'APPROVE') throw AppError.badRequest('Approve or go back to editing');
      requireSession(app);
      const problems = await readinessProblems(app._id, 'APPLICATION');
      if (problems.length) throw AppError.badRequest('Some fields still need attention', problems.map((p) => ({ path: p.label, message: p.problem })), 'REQUIRED_FIELD_MISSING');
      await handoff.resolveAction(action, 'COMPLETED', { approved: true, approvedAt: new Date() });
      return resumeAt(app, 'SUBMISSION_PENDING');
    }

    case 'RESOLVE_SUBMISSION': {
      if (decision !== 'DONE') throw AppError.badRequest('Click Done after checking the live browser');
      requireSession(app);
      await handoff.resolveAction(action, 'COMPLETED', { decision });
      return resumeAt(app, 'SUBMITTING_APPLICATION');
    }

    default:
      throw AppError.badRequest('Unsupported action');
  }
}

// ------------------------------------------------------------- fields

async function getOwnedField(userId, applicationId, fieldId) {
  const app = await loadOwnedApplication(userId, applicationId);
  const field = await ApplicationField.findOne({ _id: fieldId, application: app._id }).select('+fillPlan');
  if (!field) throw AppError.notFound('Field');
  if (app.submitAttemptedAt) throw AppError.conflict('The application was already sent; fields can no longer be changed here', 'ALREADY_SUBMITTED');
  if (workflow.isRunning(app._id)) throw AppError.conflict('The automation is busy; try again in a moment', 'ALREADY_RUNNING');
  return { app, field };
}

async function afterFieldChange(app) {
  // Re-read the page shortly: an answer can reveal follow-up fields, and
  // the open "fields need your attention" step should match the page.
  require('./liveFieldSync').schedule(app._id);
  await status.recomputeCounts(app._id);
  await status.publish(await Application.findById(app._id));
}

// User typed/selected a value in our UI: put it on the page, read it back.
async function setFieldValue(userId, applicationId, fieldId, value) {
  const { app, field } = await getOwnedField(userId, applicationId, fieldId);
  const page = requireSession(app);
  let fill;
  if (field.controlType === 'file') {
    const doc = await Resume.findOne({ _id: value, user: userId });
    if (!doc) throw AppError.badRequest('Choose one of your documents');
    fill = { kind: 'file', documentId: String(doc._id), name: doc.originalName };
    await Application.updateOne({ _id: app._id }, doc.category === 'RESUME' ? { $set: { resume: doc._id } } : doc.category === 'COVER_LETTER' ? { $set: { coverLetter: doc._id } } : { $addToSet: { additionalDocuments: doc._id } });
  } else {
    fill = fillFromUserValue(field, value);
  }
  field.userProvided = true;
  field.confirmedByUser = true;
  field.skippedByUser = false;
  field.remembered = false; // (re)save this answer in the bot's memory
  if (fill.kind !== 'file') field.value = fill.kind === 'option' ? fill.option.label : fill.kind === 'check' ? String(fill.checked) : fill.text;
  const ctx = await loadContext(await Application.findById(app._id));
  await workflow.performFill(ctx, field, fill);
  void page;
  await memory.learnFromFields(app);
  await afterFieldChange(app);
  return ApplicationField.findById(field._id);
}

// User approved a proposed value (sensitive detail, declaration, derived value).
async function confirmField(userId, applicationId, fieldId, { acknowledged, value }) {
  const { app, field } = await getOwnedField(userId, applicationId, fieldId);
  if (field.status !== 'NEEDS_USER_CONFIRMATION') throw AppError.conflict('This field is not waiting for confirmation', 'NOT_PENDING');
  if (!acknowledged) throw AppError.badRequest('Please confirm you have reviewed this');
  if (field.group === 'relatives') throw AppError.badRequest('Answer the relatives question for this section instead');
  requireSession(app);
  let fill = field.fillPlan;
  if (value !== undefined) fill = fillFromUserValue(field, value);
  if (field.isDeclaration && field.controlType === 'checkbox') fill = { kind: 'check', checked: true };
  if (!fill) throw AppError.badRequest('There is no proposed value; enter one instead');
  field.confirmedByUser = true;
  if (field.learnable) {
    // A new question answered by confirming a suggestion: remember it too.
    field.userProvided = true;
    field.remembered = false;
  }
  const ctx = await loadContext(await Application.findById(app._id));
  await workflow.performFill(ctx, field, fill);
  await memory.learnFromFields(app);
  await afterFieldChange(app);
  return ApplicationField.findById(field._id);
}

// Confirm every pending sensitive value at once (declarations excluded:
// those must be read and accepted one by one).
async function confirmAllSensitive(userId, applicationId) {
  const app = await loadOwnedApplication(userId, applicationId);
  if (workflow.isRunning(app._id)) throw AppError.conflict('The automation is busy; try again in a moment', 'ALREADY_RUNNING');
  requireSession(app);
  const fields = await ApplicationField.find({ application: app._id, status: 'NEEDS_USER_CONFIRMATION', isDeclaration: false, group: { $ne: 'relatives' } }).select('+fillPlan');
  const ctx = await loadContext(app);
  let done = 0;
  for (const f of fields) {
    if (!f.fillPlan) continue;
    f.confirmedByUser = true;
    await workflow.performFill(ctx, f, f.fillPlan);
    done += 1;
  }
  await afterFieldChange(app);
  return { confirmed: done };
}

async function skipField(userId, applicationId, fieldId) {
  const { app, field } = await getOwnedField(userId, applicationId, fieldId);
  if (field.required === true) throw AppError.badRequest('This field is required by the portal and cannot be skipped');
  if (field.isDeclaration) throw AppError.badRequest('Declarations cannot be skipped');
  field.skippedByUser = true;
  field.status = 'OPTIONAL_NOT_FILLED';
  field.reason = 'Left blank by you — remembered, so the bot leaves it blank next time too';
  field.remembered = false;
  await field.save();
  await memory.learnFromFields(app);
  await afterFieldChange(app);
  return field;
}

// "Do you have relatives working at <company>?" Only after an explicit "No"
// may the engine write NA (and only where the portal asks for NA).
async function setRelatives(userId, applicationId, { hasRelative, relatives }) {
  const app = await loadOwnedApplication(userId, applicationId);
  if (hasRelative && (!relatives || relatives.length === 0)) throw AppError.badRequest('Add the relative\'s details');
  requireSession(app);
  await Application.updateOne({ _id: app._id }, { $set: { relativesDecision: { hasRelative, relatives: hasRelative ? relatives : [], decidedAt: new Date() } } });
  // Remembered for this company, so the bot answers it by itself next time.
  await memory.rememberRelatives(userId, app.companyName, { hasRelative, relatives: hasRelative ? relatives : [] });
  const fresh = await Application.findById(app._id);
  const ctx = await loadContext(fresh);
  const fields = await ApplicationField.find({ application: app._id, phase: 'APPLICATION', group: 'relatives' }).select('+fillPlan');
  // Re-map just the relatives fields with the new decision and fill them.
  ctx.inspection = { sectionNotes: {} };
  const page = requireSession(app);
  const { detect } = require('../browser/formDetector');
  ctx.inspection = await detect(page);
  const toFill = await workflow.applyMappings(ctx, ctx.inspection.fields.filter((f) => fields.some((d) => d.fieldId === f.fieldId)));
  for (const { doc, fill } of toFill) if (fill) await workflow.performFill(ctx, doc, fill);
  await afterFieldChange(app);
  return ApplicationField.find({ application: app._id, group: 'relatives' });
}

// User finished something in the live browser: re-read the page.
async function recheck(userId, applicationId) {
  const app = await loadOwnedApplication(userId, applicationId);
  if (workflow.isRunning(app._id)) throw AppError.conflict('The automation is busy; try again in a moment', 'ALREADY_RUNNING');
  const page = requireSession(app);
  const phase = ['ACCOUNT_REVIEW_REQUIRED', 'FILLING_ACCOUNT_DETAILS'].includes(app.stage) ? 'REGISTRATION' : 'APPLICATION';
  const changed = await rescanFields(page, app._id, phase);
  await memory.learnFromFields(app);
  await afterFieldChange(app);
  return { changed, problems: await readinessProblems(app._id, phase) };
}

// A compliant password for the user to LOOK AT. Not stored, not used until
// the user sends it back in their approval.
async function suggestPassword(userId, applicationId) {
  const app = await loadOwnedApplication(userId, applicationId);
  const action = await HumanAction.findOne({ application: app._id, type: 'APPROVE_REGISTRATION', status: 'PENDING' }).lean();
  if (!action) throw AppError.conflict('No registration is waiting for approval', 'NOT_PENDING');
  return { password: generatePassword(action.payload?.passwordRules || {}), rules: action.payload?.passwordRules };
}

// Optional helper for email verification: find the portal's verification
// email (Gmail connected + setting on) and open its link in the live browser.
// The user triggers this and still confirms with Done.
async function openVerificationLink(userId, applicationId) {
  const app = await loadOwnedApplication(userId, applicationId);
  const page = requireSession(app);
  const action = await HumanAction.findOne({ application: app._id, type: 'EMAIL_VERIFICATION', status: 'PENDING' });
  if (!action) throw AppError.conflict('No email verification is pending', 'NOT_PENDING');
  if (!action.payload?.gmailAssist) throw AppError.forbidden('Connect Gmail in Settings first');
  const link = await findVerificationLink(userId, app);
  if (!link) throw AppError.notFound('Verification email');
  await page.goto(link.url, { waitUntil: 'domcontentloaded' });
  return { opened: true, from: link.from, subject: link.subject };
}

// "Take me to this field": scroll the live page to it and highlight it, so the
// user can complete it directly in the live browser view.
// Open a custom dropdown on the portal and read its choices, so the website
// can show the same list.
async function loadFieldOptions(userId, applicationId, fieldId) {
  const app = await loadOwnedApplication(userId, applicationId);
  const field = await ApplicationField.findOne({ _id: fieldId, application: app._id });
  if (!field) throw AppError.notFound('Field');
  const page = requireSession(app);
  const { probeOptions } = require('../browser/formFiller');
  sessionManager.markBotFill(app._id);
  const options = await probeOptions(page, field);
  if (!options) throw AppError.badRequest('No choices appeared when the dropdown was opened. Pick the value in the live browser instead.', undefined, 'NO_OPTIONS_FOUND');
  field.options = options;
  field.optionsProbed = true;
  field.optionsUnknown = false;
  await field.save();
  await afterFieldChange(app);
  return field;
}

async function focusField(userId, applicationId, fieldId) {
  const app = await loadOwnedApplication(userId, applicationId);
  const field = await ApplicationField.findOne({ _id: fieldId, application: app._id });
  if (!field) throw AppError.notFound('Field');
  const page = requireSession(app);
  const { locate } = require('../browser/formFiller');
  const loc = await locate(page, field);
  const el = field.controlType === 'radio' ? loc.first() : loc;
  await el.scrollIntoViewIfNeeded().catch(() => {});
  await el.evaluate((node) => {
    node.style.outline = '3px solid #f59e0b';
    node.style.outlineOffset = '2px';
    setTimeout(() => {
      node.style.outline = '';
    }, 4000);
  });
  await el.focus().catch(() => {});
  return { focused: true };
}

async function documentsFor(userId, applicationId) {
  const app = await loadOwnedApplication(userId, applicationId);
  return selectedDocuments(app);
}

module.exports = {
  loadFieldOptions,
  start,
  cancel,
  retry,
  respond,
  setFieldValue,
  confirmField,
  confirmAllSensitive,
  skipField,
  setRelatives,
  recheck,
  suggestPassword,
  openVerificationLink,
  focusField,
  documentsFor,
};
