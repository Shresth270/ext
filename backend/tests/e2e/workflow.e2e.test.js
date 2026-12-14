// End-to-end: the real workflow, real Chrome, real MongoDB, against the
// local mock portal (a site we control). Covers the whole journey:
// bot-check handoff over WebSocket -> account status question -> registration
// review/approval -> passcode (OTP) -> application form detection, Add/Remove
// sections, mapping, filling -> sensitive confirmations, relatives, declarations,
// unknown questionnaire field -> review -> approved submission -> portal
// confirmation -> duplicate-submission protection.
require('../helpers/env');
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const WebSocket = require('ws');
const { useTestDb, closeTestDb } = require('../helpers/db');
const { samplePdf, uploadFile, PROFILE } = require('../helpers/fixtures');
const mockPortal = require('../../../mock-portal/server');
const authService = require('../../services/auth/authService');
const profileService = require('../../services/profile/profileService');
const documentService = require('../../services/documents/documentService');
const history = require('../../services/application/applicationHistoryService');
const actions = require('../../services/application/applicationActionsService');
const workflow = require('../../services/application/applicationWorkflowService');
const sessionManager = require('../../services/browser/sessionManager');
const browserManager = require('../../services/browser/browserManager');
const { issueTicket } = require('../../services/events/streamTicketService');
const { attachHandoffSocket } = require('../../ws/handoffSocket');
const { createApp } = require('../../app');
const { Application, ApplicationField, HumanAction, CompanyAccount, User, LearnedAnswer } = require('../../models');

let portal;
let api;
let apiUrl;
let user;

async function settle(appId) {
  await workflow.waitForIdle(appId);
  return Application.findById(appId);
}

async function pending(appId, type) {
  const a = await HumanAction.findOne({ application: appId, status: 'PENDING', ...(type ? { type } : {}) });
  assert.ok(a, `expected a pending ${type || ''} action`);
  return a;
}

async function field(appId, label, extra = {}) {
  const f = await ApplicationField.findOne({ application: appId, label, ...extra }).select('+fillPlan');
  assert.ok(f, `field "${label}" not found`);
  return f;
}

describe('full application journey on the mock IndiGo-style portal', () => {
  before(async () => {
    await useTestDb('e2e_workflow');
    portal = await mockPortal.start(0);
    api = http.createServer(createApp());
    attachHandoffSocket(api);
    await new Promise((r) => api.listen(0, '127.0.0.1', r));
    apiUrl = `http://127.0.0.1:${api.address().port}`;

    ({ user } = await authService.register({ name: 'Asha Verma', email: 'asha.verma@example.com', password: 'SuperSecret123' }));
    await profileService.updateProfile(user._id, PROFILE);
    await documentService.storeDocument(user._id, uploadFile('asha-resume.pdf', samplePdf()), { category: 'RESUME', label: 'Main resume', makeDefault: true });
    // This journey covers the careful, manual mode: every sensitive value and
    // declaration is confirmed by the user. (Autopilot has its own e2e test.)
    await User.updateOne({ _id: user._id }, { $set: { 'autopilot.fillSensitive': false } });
  });

  after(async () => {
    await sessionManager.closeAll();
    await browserManager.shutdown();
    portal.server.close();
    api.close();
    await closeTestDb();
  });

  let appId;

  test('a bot-check page pauses the workflow and the user solves it through the live handoff socket', async () => {
    const app = await history.create(user._id, {
      companyName: 'IndiGo',
      jobTitle: 'Senior Software Engineer - Digital',
      applicationUrl: `${portal.url}/careers/job/R-1042?challenge=1`,
      adapterKey: 'auto',
    });
    appId = app._id;
    await actions.start(user._id, appId);
    let a = await settle(appId);
    assert.equal(a.stage, 'CAPTCHA_REQUIRED');
    const action = await pending(appId, 'COMPLETE_CHALLENGE');
    assert.equal(action.requiresLiveBrowser, true);
    assert.equal(action.payload.challengeType, 'BOT_INTERSTITIAL');

    // "Done" without solving: the workflow re-checks and pauses again with a failure note.
    await actions.respond(user._id, action._id, { decision: 'DONE' });
    a = await settle(appId);
    assert.equal(a.stage, 'CAPTCHA_REQUIRED');
    const again = await pending(appId, 'COMPLETE_CHALLENGE');
    assert.match(again.failureMessage, /still showing/);

    // The human solves it via the WebSocket handoff (clicks in the streamed page).
    const page = sessionManager.getPage(appId);
    const box = async (sel) => {
      const b = await page.locator(sel).boundingBox();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    const { ticket } = issueTicket({ userId: user._id, purpose: 'handoff', applicationId: appId });
    const ws = new WebSocket(`${apiUrl.replace('http', 'ws')}/ws/handoff?ticket=${ticket}`);
    const firstFrame = new Promise((resolve) => ws.on('message', (m) => JSON.parse(m).type === 'frame' && resolve(true)));
    await new Promise((r) => ws.on('open', r));
    assert.equal(await firstFrame, true, 'receives a screencast frame');
    ws.send(JSON.stringify({ type: 'click', ...(await box('input[name="human"]')) }));
    await page.waitForTimeout(300);
    ws.send(JSON.stringify({ type: 'click', ...(await box('button[type="submit"]')) }));
    await page.getByText('Apply now').waitFor();
    ws.close();

    // A reused ticket is rejected.
    const reuse = new WebSocket(`${apiUrl.replace('http', 'ws')}/ws/handoff?ticket=${ticket}`);
    await new Promise((resolve) => reuse.on('error', resolve));

    await actions.respond(user._id, again._id, { decision: 'DONE' });
    a = await settle(appId);
    // Job page -> Apply -> sign-in page; no known account, so the user is asked.
    assert.equal(a.stage, 'HUMAN_ACTION_REQUIRED');
    assert.equal(a.accountStatus, 'ACCOUNT_STATUS_UNKNOWN');
    assert.equal(a.resolvedAdapter, 'indigo', 'adapter recognised once the real portal page is visible');
    await pending(appId, 'RESOLVE_ACCOUNT_STATUS');
  });

  test('registration is prepared, reviewed and only submitted after approval', async () => {
    const ask = await pending(appId, 'RESOLVE_ACCOUNT_STATUS');
    await actions.respond(user._id, ask._id, { decision: 'CREATE_ACCOUNT' });
    const a = await settle(appId);
    assert.equal(a.stage, 'ACCOUNT_REVIEW_REQUIRED');
    const review = await pending(appId, 'APPROVE_REGISTRATION');
    const rules = review.payload.passwordRules;
    assert.deepEqual(
      { min: rules.minLength, max: rules.maxLength, upper: rules.requireUpper, lower: rules.requireLower, digitOrPunct: rules.requireDigitOrSpecial, noSpaces: rules.noSpaces, ascii: rules.asciiOnly },
      { min: 8, max: 18, upper: true, lower: true, digitOrPunct: true, noSpaces: true, ascii: true }
    );
    assert.equal(review.payload.choices.visibilityOptions.length, 3);
    assert.equal(review.payload.choices.termsViaDialog, true);

    // Plain fields were filled; nothing submitted; marketing box un-ticked.
    const page = sessionManager.getPage(appId);

    // Scrolling in the live view scrolls the portal page (and only by what was sent).
    await page.evaluate(() => window.scrollTo(0, 0));
    const { ticket: scrollTicket } = issueTicket({ userId: user._id, purpose: 'handoff', applicationId: appId });
    const sws = new WebSocket(`${apiUrl.replace('http', 'ws')}/ws/handoff?ticket=${scrollTicket}`);
    await new Promise((r) => sws.on('open', r));
    sws.send(JSON.stringify({ type: 'scroll', deltaY: 300, x: 640, y: 400 }));
    await page.waitForFunction(() => window.scrollY >= 250, null, { timeout: 5000 });
    sws.send(JSON.stringify({ type: 'scroll-to', position: 'top' }));
    await page.waitForFunction(() => window.scrollY === 0, null, { timeout: 5000 });
    sws.close();
    assert.equal(await page.inputValue('#email'), 'asha.verma@example.com');
    assert.equal(await page.inputValue('#emailConfirm'), 'asha.verma@example.com');
    assert.equal(await page.inputValue('#firstName'), 'Asha');
    assert.equal(await page.inputValue('#countryCode'), 'IN');
    assert.equal(await page.inputValue('#phone'), '9000000001');
    assert.equal(await page.inputValue('#residence'), 'India');
    assert.equal(await page.isChecked('#careerUpdates'), false, 'pre-ticked marketing box must be un-ticked');
    assert.equal(await page.inputValue('#password'), '', 'password not entered before approval');
    assert.equal((await (await fetch(`${portal.url}/__test/state`)).json()).pending.length, 0);

    // Password that breaks the displayed rules is refused.
    await assert.rejects(
      actions.respond(user._id, review._id, { decision: 'APPROVE', password: 'short1', profileVisibility: 'Only recruiters managing jobs I apply to', acceptTerms: true }),
      (err) => err.code === 'PASSWORD_POLICY_FAILED'
    );
    // Terms must be accepted explicitly.
    await assert.rejects(
      actions.respond(user._id, review._id, { decision: 'APPROVE', password: 'GoodPass#2026', profileVisibility: 'Only recruiters managing jobs I apply to', acceptTerms: false }),
      (err) => err.code === 'TERMS_NOT_ACCEPTED'
    );
    // A generated password is offered for review, never stored.
    const suggestion = await actions.suggestPassword(user._id, appId);
    assert.match(suggestion.password, /^[^\s]{8,18}$/);

    await actions.respond(user._id, review._id, {
      decision: 'APPROVE',
      password: 'GoodPass#2026',
      profileVisibility: 'Only recruiters managing jobs I apply to',
      jobAlertsOptIn: false,
      careerUpdatesOptIn: false,
      acceptTerms: true,
      saveCredentials: false,
    });
    const after = await settle(appId);
    assert.equal(after.stage, 'OTP_VERIFICATION_REQUIRED');
    const approved = await HumanAction.findOne({ application: appId, type: 'APPROVE_REGISTRATION', status: 'COMPLETED' }).lean();
    assert.equal(JSON.stringify(approved.response).includes('GoodPass'), false, 'password never stored in the action');
    const account = await CompanyAccount.findOne({ user: user._id }).select('+encryptedPassword');
    assert.equal(account.status, 'PENDING_VERIFICATION');
    assert.equal(account.credentialSaved, false);
    assert.equal(account.encryptedPassword, null);
  });

  test('the passcode step is handed to the user, then the application form is detected and filled', async () => {
    const otpAction = await pending(appId, 'OTP');
    // Wrong code first: the portal rejects it and the workflow asks again.
    await actions.respond(user._id, otpAction._id, { decision: 'DONE', otp: '000000' });
    let a = await settle(appId);
    assert.equal(a.stage, 'OTP_VERIFICATION_REQUIRED');
    const retry = await pending(appId, 'OTP');
    assert.match(retry.failureMessage || '', /still showing/);

    const state = await (await fetch(`${portal.url}/__test/state`)).json();
    const code = state.inbox.find((m) => m.to === 'asha.verma@example.com' && m.passcode).passcode;
    await actions.respond(user._id, retry._id, { decision: 'DONE', otp: code });
    a = await settle(appId);
    assert.equal(a.stage, 'MANUAL_INPUT_REQUIRED', a.lastError?.message);
    assert.equal(a.accountVerified, true);

    const portalUser = (await (await fetch(`${portal.url}/__test/state`)).json()).users[0];
    assert.equal(portalUser.visibility, 'APPLIED');
    assert.equal(portalUser.careerUpdates, false);
    assert.equal(portalUser.termsAccepted, true);

    // Auto-filled from the profile
    assert.equal((await field(appId, 'First Name', { phase: 'APPLICATION' })).status, 'FILLED');
    assert.equal((await field(appId, 'State / Province')).value, 'Haryana');
    assert.equal((await field(appId, 'Country Code')).value, '+91');
    assert.equal((await field(appId, 'Fixed Annual Pay (in INR)')).value, '1800000');
    assert.equal((await field(appId, 'Annual Variable Pay (in INR)')).value, '200000');
    assert.equal((await field(appId, 'Expected CTC (in INR)')).value, '2600000');
    assert.equal((await field(appId, 'Experience (in months)')).value, '74');
    assert.equal((await field(appId, 'Notice Period')).value, '60 Days');
    assert.equal((await field(appId, 'Serving Notice Since')).value, '15/11/2026');
    assert.equal((await field(appId, 'Resume/CV')).status, 'FILLED');
    // Repeatable sections were added to match the profile
    const companies = await ApplicationField.find({ application: appId, label: 'Company Name', section: 'Work Experience' }).sort({ instance: 1 });
    assert.deepEqual(companies.map((f) => f.value), ['Example Tech Pvt Ltd', 'Sample Systems Ltd']);
    assert.equal((await field(appId, 'Currently Working', { instance: 0 })).value, 'Yes');
    assert.equal((await field(appId, 'Language')).value, 'English');
    assert.equal((await field(appId, 'Willing to Relocate')).value, 'Yes');
    assert.equal((await field(appId, 'Professional Achievements')).status, 'FILLED');
    // Non-applicable pilot sections were removed, as the form instructs
    assert.equal(await ApplicationField.countDocuments({ application: appId, label: 'Aircraft Name', status: { $ne: 'OPTIONAL_NOT_FILLED' } }), 0);
    const page = sessionManager.getPage(appId);
    assert.equal(await page.locator('[data-block="aircraft"]').count(), 0);

    // Needs the user
    assert.equal((await field(appId, 'Date Of Birth')).status, 'NEEDS_USER_CONFIRMATION');
    assert.equal((await field(appId, 'Gender')).status, 'NEEDS_USER_CONFIRMATION');
    assert.equal((await field(appId, 'Typed Signature')).status, 'NEEDS_USER_CONFIRMATION');
    assert.equal((await field(appId, 'Typed Signature')).isDeclaration, true);
    assert.equal(await page.isChecked('#typedSignature'), false, 'declaration never ticked automatically');
    assert.equal((await field(appId, 'Name of relative')).status, 'NEEDS_USER_CONFIRMATION');
    const why = await field(appId, 'Why do you want to join IndiGo?');
    assert.equal(why.status, 'NEEDS_USER_INPUT');
    assert.equal(why.learnable, true);
    assert.match(why.reason, /New question/);
    assert.equal(await page.inputValue('#whyJoin'), '', 'unknown fields are left blank');
    // Optional, but new to the bot: asked once, like required ones
    const passport = await field(appId, 'Do you hold a valid Indian passport?');
    assert.equal(passport.status, 'NEEDS_USER_INPUT');
    assert.equal(passport.learnable, true);

    a = await Application.findById(appId);
    assert.ok(a.counts.filled > 30, `filled ${a.counts.filled}`);
    assert.ok(a.counts.requiredNeedingInput > 0);
  });

  test('continuing with fields still open is refused; the user completes them and approves the review', async () => {
    const manual = await pending(appId, 'MANUAL_FIELDS');
    await assert.rejects(actions.respond(user._id, manual._id, { decision: 'CONTINUE' }), (err) => err.code === 'REQUIRED_FIELD_MISSING');

    const r = await actions.confirmAllSensitive(user._id, appId);
    assert.ok(r.confirmed >= 4);
    assert.equal((await field(appId, 'Date Of Birth')).value, '14/03/1992');
    assert.equal((await field(appId, 'Candidate Full Name as per Aadhaar')).value, 'Asha Verma');

    await actions.setRelatives(user._id, appId, { hasRelative: false });
    assert.equal((await field(appId, 'Do you have any relative working at IndiGo/InterGlobe Group companies?')).value, 'NA');
    assert.equal((await field(appId, 'Relationship')).value, 'NA');
    assert.equal((await field(appId, 'Designation', { section: 'Relatives Working' })).value, 'NA');

    const sig = await field(appId, 'Typed Signature');
    await assert.rejects(actions.confirmField(user._id, appId, sig._id, { acknowledged: false }));
    await actions.confirmField(user._id, appId, sig._id, { acknowledged: true });
    assert.equal(await sessionManager.getPage(appId).isChecked('#typedSignature'), true);

    const why = await field(appId, 'Why do you want to join IndiGo?');
    await actions.setFieldValue(user._id, appId, why._id, 'I want to build reliable systems for millions of travellers.');
    assert.equal((await field(appId, 'Why do you want to join IndiGo?')).status, 'FILLED');
    const passport = await field(appId, 'Do you hold a valid Indian passport?');
    await actions.skipField(user._id, appId, passport._id);

    // Both answers are now in the bot's memory (the "why" one only for IndiGo)
    const learned = await LearnedAnswer.find({ user: user._id, kind: 'FIELD' }).lean();
    const whyMem = learned.find((m) => /why/i.test(m.label));
    assert.equal(whyMem.value, 'I want to build reliable systems for millions of travellers.');
    assert.ok(whyMem.companyScope, 'a company-specific answer is scoped to that company');
    assert.equal(learned.find((m) => /passport/i.test(m.label)).skip, true);
    assert.equal((await LearnedAnswer.findOne({ user: user._id, kind: 'RELATIVES' }).lean()).value.hasRelative, false);

    await actions.respond(user._id, manual._id, { decision: 'CONTINUE' });
    const a = await settle(appId);
    assert.equal(a.stage, 'APPLICATION_REVIEW_REQUIRED', a.lastError?.message);
    const review = await pending(appId, 'APPROVE_SUBMISSION');
    assert.ok(review.payload.fields.length > 30);
    assert.equal((await (await fetch(`${portal.url}/__test/state`)).json()).applications.length, 0, 'not submitted before approval');
  });

  test('submission happens once, after approval, and is confirmed from the portal response', async () => {
    const review = await pending(appId, 'APPROVE_SUBMISSION');
    await actions.respond(user._id, review._id, { decision: 'APPROVE' });
    const a = await settle(appId);
    assert.equal(a.stage, 'SUBMISSION_CONFIRMED', a.lastError?.message);
    assert.equal(a.submissionStatus, 'SUBMISSION_CONFIRMED_BY_PORTAL');
    assert.match(a.portalReference, /^IGA-\d+$/);
    assert.equal(a.emailStatus, 'NOT_CONNECTED');
    assert.ok(a.submittedSnapshot.some((s) => s.label === 'Date Of Birth' && /sensitive/.test(s.value)), 'sensitive values masked in snapshot');

    const state = await (await fetch(`${portal.url}/__test/state`)).json();
    assert.equal(state.applications.length, 1);
    const sent = state.applications[0].fields;
    assert.equal(sent.fixedPay, '1800000');
    assert.equal(sent.variablePay, '200000');
    assert.equal(sent.expectedCtc, '2600000');
    assert.equal(sent.dob, '14/03/1992');
    assert.equal(sent.phoneCountryCode, '+91');
    assert.equal(sent.relHas, 'NA');
    assert.equal(sent.typedSignature, '1');
    assert.equal(sent.work_0_company, 'Example Tech Pvt Ltd');
    assert.equal(sent.work_1_company, 'Sample Systems Ltd');
    assert.equal(sent.work_1_to, '31/12/2020');
    assert.equal(sent.lang_0_language, 'English');
    assert.equal(sent.mobility_0_relocate, 'Yes');
    assert.equal(state.applications[0].files.resume.name, 'asha-resume.pdf');
    assert.equal(Object.keys(sent).some((k) => k.startsWith('aircraft_')), false);

    // No second submission: retry is refused and re-running changes nothing.
    await assert.rejects(actions.retry(user._id, appId), (err) => err.code === 'POSSIBLY_SUBMITTED');
    await workflow.run(appId, 'RESUME');
    assert.equal((await (await fetch(`${portal.url}/__test/state`)).json()).applications.length, 1);
  });
});
