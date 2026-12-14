// The application automation workflow — a resumable state machine.
//
// How it runs
//   run(applicationId) loads the application and repeatedly calls the
//   handler for its current stage. A handler either returns the next stage
//   (the loop continues), or PAUSES: it creates a HumanAction, moves to a
//   waiting stage, records where to continue (resumeStage) and stops.
//   When the user responds (applicationActionsService), the stage is set to
//   resumeStage and run() is called again.
//
// Guarantees
//   - Nothing is submitted (registration or application) without an approved
//     HumanAction.
//   - submitAttemptedAt is saved BEFORE the submit click; once set, the
//     workflow never clicks submit again on its own.
//   - Success is only recorded on explicit evidence from the portal.
//   - CAPTCHAs, OTPs and verification are always handed to the user.
const logger = require('../../config/logger');
const env = require('../../config/env');
const { Application, ApplicationField, AutomationRun, CompanyAccount, HumanAction, JobOpportunity } = require('../../models');
const { TERMINAL_STAGES, POST_SUBMIT_STAGES } = require('../../models/enums');
const sessionManager = require('../browser/sessionManager');
const { detect } = require('../browser/formDetector');
const { detectChallenge, isHumanVerification } = require('../browser/challengeDetector');
const { mapFields } = require('../browser/fieldMapper');
const { fillField, probeOptions, clickButton, FillError } = require('../browser/formFiller');
const { uploadDocument } = require('../browser/documentUploader');
const { rescanFields, readinessProblems } = require('../browser/formValidator');
const { findButton, pressSubmit, inspectAfterSubmit, waitForSettle } = require('../browser/submissionService');
const { resolveAdapter } = require('../browser/adapters');
const { identityProviderFor, automatedSignInBlocked } = require('../browser/identityProviders');
const { cleanJobUrl, sessionErrorPage } = require('../browser/portalUrls');
const { classifyPage } = require('../account/accountDetectionService');
const accountCreation = require('../account/accountCreationService');
const { inspectRegistrationOutcome, enterOtp } = require('../account/accountVerificationService');
const { validatePassword, generatePassword } = require('../browser/passwordRules');
const { getPortalPassword, pickVisibility } = require('../autopilot/autopilotService');
const { waitForVerification } = require('../email/verificationMailService');
const memoryService = require('../memory/learnedAnswerService');
const { signInWithSavedCredentials } = require('../account/loginService');
const vault = require('../security/credentialVault');
const handoff = require('../browser/humanHandoffService');
const status = require('./applicationStatusService');
const { notify } = require('../notifications/notificationService');
const { assertSafePortalUrl } = require('../../utils/urlGuard');
const { loadContext, selectedDocuments, gmailConnected, upsertDetectedFields } = require('./workflowContext');

const WAIT = Symbol('WAIT');
const STOP = Symbol('STOP');
const MAX_STEPS = 60;
const MAX_VERIFICATION_ATTEMPTS = 5;
const MAX_LOGIN_ATTEMPTS = 3;

const running = new Map(); // applicationId -> Promise

// ------------------------------------------------------------------ helpers

function page(ctx) {
  return sessionManager.requirePage(ctx.app._id);
}

async function freshInspection(ctx) {
  ctx.inspection = await detect(page(ctx));
  // The first page (e.g. a bot check) may not say whose portal this is;
  // re-check the adapter while it is still the generic fallback.
  if ((ctx.app.adapterKey || 'auto') === 'auto' && (!ctx.adapter || ctx.adapter.key === 'generic')) {
    const better = resolveAdapter('auto', { host: ctx.app.portalHost, text: ctx.inspection.text });
    if (better.key !== 'generic') {
      ctx.adapter = better;
      await Application.updateOne({ _id: ctx.app._id }, { $set: { resolvedAdapter: better.key } });
      ctx.app.resolvedAdapter = better.key;
    }
  }
  return ctx.inspection;
}

async function pause(ctx, stage, { type, title, instructions, payload = {}, requiresLiveBrowser = false, failureMessage = null }, resumeStage) {
  ctx.app = await status.setStage(ctx.app, stage, { resumeStage, previousOutcome: 'COMPLETED' });
  const action = await handoff.createAction(ctx.app, { type, title, instructions, payload, requiresLiveBrowser });
  if (requiresLiveBrowser) await sessionManager.bringToFront(ctx.app._id); // visible Chrome: show the tab that needs you
  if (failureMessage) {
    action.failureMessage = failureMessage;
    await action.save();
  }
  await status.recomputeCounts(ctx.app._id);
  await status.publish(await Application.findById(ctx.app._id));
  return WAIT;
}

async function stop(ctx, stage, code, extra) {
  if (code) await status.recordError(ctx.app, code, extra);
  ctx.app = await status.setStage(ctx.app, stage, { previousOutcome: 'FAILED' });
  if (['APPLICATION_FAILED', 'APPLICATION_BLOCKED'].includes(stage)) {
    await notify(ctx.app.user, { applicationId: ctx.app._id, type: 'APPLICATION_FAILED', title: `${ctx.app.companyName}: stopped`, message: ctx.app.lastError?.message || 'The workflow stopped.' });
  }
  return STOP;
}

async function bumpAttempt(ctx, kind) {
  const updated = await Application.findByIdAndUpdate(ctx.app._id, { $inc: { [`attempts.${kind}`]: 1 } }, { new: true });
  ctx.app.attempts = updated.attempts;
  return updated.attempts[kind];
}

const CHALLENGE_TEXT = {
  RECAPTCHA: 'The portal is showing a reCAPTCHA check.',
  HCAPTCHA: 'The portal is showing an hCaptcha check.',
  TURNSTILE: 'The portal is showing a Cloudflare Turnstile check.',
  IMAGE_CHALLENGE: 'The portal is showing an image challenge.',
  BOT_INTERSTITIAL: 'The portal is showing a "verify you are human" page.',
};

// Hands a verification challenge to the user. `resumeStage` is the step that
// re-checks the page afterwards; it will pause again (with a failure note) if
// the challenge is still there.
async function pauseForChallenge(ctx, challenge, resumeStage, { stillThere = false } = {}) {
  // Autopilot: a code or verification link sent by email is read from the
  // user's Gmail and used straight away. CAPTCHAs always go to the user.
  if (['OTP', 'EMAIL_VERIFICATION'].includes(challenge.type)) {
    const next = await verifyFromGmail(ctx, challenge, resumeStage);
    if (next) return next;
  }
  const attempts = await bumpAttempt(ctx, 'verification');
  if (attempts > MAX_VERIFICATION_ATTEMPTS) return stop(ctx, 'APPLICATION_BLOCKED', 'TOO_MANY_ATTEMPTS');
  const failureMessage = stillThere ? 'The website is still showing the verification. Please try again.' : null;

  if (challenge.type === 'OTP') {
    return pause(ctx, 'OTP_VERIFICATION_REQUIRED', {
      type: 'OTP',
      title: 'Enter the one-time code',
      instructions: 'The portal sent you a one-time code. Type it here (it is entered straight into the page and never saved) or type it in the live browser and click Done.',
      payload: { challengeType: 'OTP' },
      requiresLiveBrowser: true,
      failureMessage,
    }, resumeStage);
  }
  if (challenge.type === 'EMAIL_VERIFICATION') {
    return pause(ctx, 'EMAIL_VERIFICATION_REQUIRED', {
      type: 'EMAIL_VERIFICATION',
      title: 'Verify your email',
      instructions: 'The portal sent a verification email. Open it and click the verification link, then click Done here.',
      payload: { challengeType: 'EMAIL_VERIFICATION', gmailAssist: await gmailConnected(ctx.app.user) },
      failureMessage,
    }, resumeStage);
  }
  if (challenge.type === 'ACCESS_RESTRICTED') return stop(ctx, 'APPLICATION_BLOCKED', 'ACCESS_PROHIBITED');

  return pause(ctx, 'CAPTCHA_REQUIRED', {
    type: 'COMPLETE_CHALLENGE',
    title: 'Complete the human verification',
    instructions: `${CHALLENGE_TEXT[challenge.type] || 'The portal is asking for human verification.'} Open the live browser, complete it yourself, then click Done. The automation will not touch it.`,
    payload: { challengeType: challenge.type, embedded: Boolean(challenge.embedded), signals: challenge.signals },
    requiresLiveBrowser: true,
    failureMessage,
  }, resumeStage);
}

// Reads the one-time code / verification link from Gmail and enters / opens
// it. Returns the stage to continue with, or null to ask the user instead.
async function verifyFromGmail(ctx, challenge, resumeStage) {
  const session = sessionManager.get(ctx.app._id);
  if (!session || !(await gmailConnected(ctx.app.user))) return null;
  const tries = await bumpAttempt(ctx, 'autoVerify');
  if (tries > 3) return null;
  session.usedMailIds = session.usedMailIds || new Set();
  const since = session.verificationSince || new Date(Date.now() - 15 * 60 * 1000);
  const kind = challenge.type === 'OTP' ? 'CODE' : 'LINK';
  await status.log(ctx.app, kind === 'CODE' ? 'Waiting for the one-time code in your Gmail…' : 'Waiting for the verification email in your Gmail…');
  const found = await waitForVerification(ctx.app.user, ctx.app, {
    kind,
    since,
    used: session.usedMailIds,
    // A second try (the first code was rejected) only waits for a fresh email briefly.
    timeoutSeconds: tries === 1 ? env.AUTOPILOT_EMAIL_WAIT_SECONDS : Math.min(30, env.AUTOPILOT_EMAIL_WAIT_SECONDS),
  });
  if (!found) {
    await status.log(ctx.app, 'The verification email did not arrive in time — asking you instead');
    return null;
  }
  session.usedMailIds.add(found.messageId);
  const p = page(ctx);
  try {
    if (found.code) {
      await enterOtp(p, found.code, { fillField }); // used once, never stored or logged
      await status.log(ctx.app, 'Entered the one-time code from your Gmail');
    } else {
      await assertSafePortalUrl(found.url);
      await p.goto(found.url, { waitUntil: 'domcontentloaded' });
      await status.log(ctx.app, 'Opened the verification link from your Gmail');
    }
  } catch (err) {
    logger.warn('Automatic verification failed', { applicationId: String(ctx.app._id), code: err.code });
    return null;
  }
  await waitForSettle(p);
  return resumeStage;
}

// The job's address without session tokens (null if it only worked in the
// browser it was copied from).
function jobUrl(ctx) {
  try {
    const c = cleanJobUrl(ctx.app.applicationUrl);
    return c.sessionOnly ? null : c.url.toString();
  } catch {
    return ctx.app.applicationUrl;
  }
}

// SuccessFactors' "The requested operation is not available" (an expired or
// foreign session token): reopen the job once from its clean address; if that
// does not help, hand the step to the user. Returns null when not on that page.
async function portalSessionErrorStep(ctx, resumeStage) {
  if (!sessionErrorPage(ctx.inspection)) return null;
  const url = jobUrl(ctx);
  if (!url) return stop(ctx, 'APPLICATION_FAILED', 'SESSION_ONLY_LINK');
  if (!ctx.sessionErrorRetried) {
    ctx.sessionErrorRetried = true;
    await status.log(ctx.app, 'The careers site showed an expired page — opening the job again');
    await page(ctx).goto(url, { waitUntil: 'domcontentloaded' });
    await waitForSettle(page(ctx));
    await freshInspection(ctx);
    if (!sessionErrorPage(ctx.inspection)) return null;
  }
  await status.recordError(ctx.app, 'PORTAL_SESSION_EXPIRED');
  return pause(ctx, 'HUMAN_ACTION_REQUIRED', {
    type: 'NAVIGATE_TO_FORM',
    title: 'Open the job again',
    instructions: 'The careers site says "The requested operation is not available" (an expired page). In the live browser, go back to the job on the careers site and press Apply, then click Done.',
    payload: { target: 'APPLICATION' },
    requiresLiveBrowser: true,
  }, resumeStage);
}

// Portal email + password saved in Settings → Autopilot.
function canAutoSignIn(ctx) {
  return Boolean(ctx.autopilot?.portalEmail && ctx.autopilot?.hasPortalPassword);
}

// ...and the user authorised the bot to accept terms and submit for them.
function canAutoRegister(ctx) {
  return canAutoSignIn(ctx) && Boolean(ctx.autopilot.authorizeSubmission);
}

// A decision the user delegated in Settings, recorded like a normal approval
// so the history shows what was approved, when and on whose authority.
async function recordAutoApproval(ctx, type, { title, payload, response }) {
  return HumanAction.create({
    application: ctx.app._id,
    user: ctx.app.user,
    type,
    stage: ctx.app.stage,
    title,
    instructions: 'Approved automatically under your Autopilot authorisation (Settings → Autopilot).',
    payload: { ...payload, auto: true },
    status: 'COMPLETED',
    resolvedAt: new Date(),
    response: { ...response, approved: true, auto: true, approvedAt: new Date(), authorizedAt: ctx.user.autopilot?.authorizedAt || null },
  });
}

// The page is a Google / Microsoft / Apple... sign-in page, not the portal's
// own: the user signs in there themselves (the bot never types into it). If the
// provider refuses automated browsers, stop and say so — never work around it.
// Returns null when the page is not such a page.
async function identityProviderStep(ctx, resumeStage) {
  const inspection = ctx.inspection;
  const provider = identityProviderFor(inspection?.url || '');
  if (automatedSignInBlocked(inspection)) {
    await status.log(ctx.app, `${provider || 'The sign-in provider'} refused to sign in inside an automated browser`);
    return stop(ctx, 'APPLICATION_BLOCKED', 'AUTOMATED_SIGN_IN_BLOCKED', provider ? `(Provider: ${provider}.)` : undefined);
  }
  if (!provider) return null;
  const again = await justCompleted(ctx, 'SIGN_IN');
  return pause(ctx, 'ACCOUNT_LOGIN_REQUIRED', {
    type: 'SIGN_IN',
    title: `Sign in with your ${provider} account`,
    instructions: `${ctx.app.companyName}'s careers site uses your ${provider} account. Sign in yourself in the live browser — Job Maxxxing never types into ${provider} sign-in pages and never sees that password. Click Done when the careers site shows you as signed in.`,
    payload: { provider },
    requiresLiveBrowser: true,
    failureMessage: again ? `The ${provider} sign-in page is still showing.` : null,
  }, resumeStage);
}

// Was the last action of this type just completed (i.e. are we re-checking
// after the user said "Done")?
async function justCompleted(ctx, type) {
  const last = await HumanAction.findOne({ application: ctx.app._id, type }).sort({ createdAt: -1 }).lean();
  return Boolean(last && last.status === 'COMPLETED' && Date.now() - new Date(last.resolvedAt).getTime() < 30 * 60 * 1000);
}

// The most recent approval of a type that is still valid. A new review
// supersedes older approvals, so an old "yes" can never authorise a changed form.
async function latestApproval(applicationId, type) {
  const a = await HumanAction.findOne({ application: applicationId, type, status: 'COMPLETED' }).sort({ resolvedAt: -1 }).lean();
  return a && a.response?.approved && !a.response?.superseded ? a : null;
}

async function supersedeApprovals(applicationId, type) {
  await HumanAction.updateMany({ application: applicationId, type, status: 'COMPLETED' }, { $set: { 'response.superseded': true } });
}

async function companyAccountFor(ctx) {
  const email = ctx.autopilot.portalEmail;
  return CompanyAccount.findOne({ user: ctx.app.user, portalHost: ctx.app.portalHost, loginEmail: email });
}

// ------------------------------------------------------------------ handlers

async function openPortal(ctx) {
  const startUrl = jobUrl(ctx);
  if (!startUrl) return stop(ctx, 'APPLICATION_FAILED', 'SESSION_ONLY_LINK');
  await assertSafePortalUrl(startUrl);
  const session = await sessionManager.open(ctx.app);
  let response;
  try {
    response = await session.page.goto(startUrl, { waitUntil: 'domcontentloaded' });
  } catch (err) {
    logger.warn('Portal did not load', { applicationId: String(ctx.app._id), err: err.message });
    return stop(ctx, 'APPLICATION_FAILED', 'WEBSITE_UNAVAILABLE');
  }
  await waitForSettle(session.page);
  const inspection = await freshInspection(ctx);
  const adapter = resolveAdapter(ctx.app.adapterKey, { host: ctx.app.portalHost, text: inspection.text });
  ctx.adapter = adapter;
  await status.update(ctx.app, { resolvedAdapter: adapter.key });

  if (automatedSignInBlocked(inspection)) return identityProviderStep(ctx, 'CHECKING_ACCOUNT_STATUS');
  const challenge = detectChallenge(inspection, { httpStatus: response ? response.status() : undefined });
  if (challenge.blocking && challenge.type === 'ACCESS_RESTRICTED') return stop(ctx, 'APPLICATION_BLOCKED', 'ACCESS_PROHIBITED');
  if (challenge.blocking && isHumanVerification(challenge.type) && !challenge.embedded) return pauseForChallenge(ctx, challenge, 'CHECKING_ACCOUNT_STATUS');
  if (response && response.status() >= 500) return stop(ctx, 'APPLICATION_FAILED', 'WEBSITE_UNAVAILABLE');
  return 'CHECKING_ACCOUNT_STATUS';
}

async function checkAccountStatus(ctx) {
  const p = page(ctx);
  // The user may have just clicked something in the live browser: let any
  // navigation finish before reading the page.
  await waitForSettle(p, 8000);
  let inspection = await freshInspection(ctx);
  const expired = await portalSessionErrorStep(ctx, 'CHECKING_ACCOUNT_STATUS');
  if (expired) return expired;
  inspection = ctx.inspection;
  // A Google / Microsoft / ... sign-in page (checked first: its own checks belong to the user).
  const providerStep = await identityProviderStep(ctx, 'CHECKING_ACCOUNT_STATUS');
  if (providerStep) return providerStep;
  const challenge = detectChallenge(inspection);
  if (challenge.blocking && !challenge.embedded) {
    const again = await justCompleted(ctx, challenge.type === 'OTP' ? 'OTP' : challenge.type === 'EMAIL_VERIFICATION' ? 'EMAIL_VERIFICATION' : 'COMPLETE_CHALLENGE');
    return pauseForChallenge(ctx, challenge, 'CHECKING_ACCOUNT_STATUS', { stillThere: again });
  }

  const cls = classifyPage(inspection, ctx.adapter);
  const account = await companyAccountFor(ctx);
  const knownAccount = account && ['ACTIVE', 'EXISTS', 'PENDING_VERIFICATION', 'PENDING_APPROVAL'].includes(account.status);

  switch (cls.state) {
    case 'APPLICATION_FORM':
      await status.update(ctx.app, { accountStatus: cls.loggedIn ? 'LOGGED_IN' : ctx.app.accountStatus || 'NOT_REQUIRED', accountVerified: true });
      // Reaching the form after the passcode / verification step means the new account works.
      if (account && account.status !== 'ACTIVE' && (cls.loggedIn || account.status === 'PENDING_VERIFICATION')) {
        await CompanyAccount.updateOne({ _id: account._id }, { $set: { status: 'ACTIVE', verifiedAt: new Date() } });
      }
      return 'DETECTING_FORM_FIELDS';
    case 'LOGGED_IN':
      await status.update(ctx.app, { accountStatus: 'LOGGED_IN', accountVerified: true });
      if (account && account.status !== 'ACTIVE') await CompanyAccount.updateOne({ _id: account._id }, { $set: { status: 'ACTIVE', verifiedAt: new Date(), lastLoginAt: new Date() } });
      return 'OPENING_JOB_APPLICATION';
    case 'JOB_PAGE':
      if (ctx.applyClicks >= 2) break;
      ctx.applyClicks += 1;
      await clickButton(p, cls.applyButton);
      await waitForSettle(p);
      return 'CHECKING_ACCOUNT_STATUS';
    case 'SIGN_IN_FORM':
      if (knownAccount || ctx.app.accountStatus === 'ACCOUNT_EXISTS' || cls.accountExists) {
        await status.update(ctx.app, { accountStatus: 'ACCOUNT_EXISTS' });
        return 'ACCOUNT_LOGIN_REQUIRED';
      }
      if (ctx.app.accountStatus === 'ACCOUNT_REQUIRED') return 'ACCOUNT_CREATION_REQUIRED';
      await status.update(ctx.app, { accountStatus: 'ACCOUNT_STATUS_UNKNOWN' });
      // Autopilot: try the portal email + password; if that fails, register.
      if (canAutoSignIn(ctx) && !ctx.app.autoLoginTried) return 'ACCOUNT_LOGIN_REQUIRED';
      if (canAutoRegister(ctx) && !ctx.app.autoCreateTried) {
        await status.update(ctx.app, { accountStatus: 'ACCOUNT_REQUIRED', autoCreateTried: true });
        return 'ACCOUNT_CREATION_REQUIRED';
      }
      return pause(ctx, 'HUMAN_ACTION_REQUIRED', {
        type: 'RESOLVE_ACCOUNT_STATUS',
        title: `Do you already have an account on the ${ctx.app.companyName} careers portal?`,
        instructions: `The portal shows a sign-in page. If you already have an account with ${ctx.autopilot.portalEmail || 'your email'}, choose "I have an account" and sign in through the live browser. Otherwise choose "Create a new account".`,
        payload: { options: ['HAVE_ACCOUNT', 'CREATE_ACCOUNT'], evidence: cls.evidence, canCreate: Boolean(cls.createLink || cls.createButton) },
      }, 'CHECKING_ACCOUNT_STATUS');
    case 'REGISTRATION_FORM':
      if (knownAccount || ctx.app.accountStatus === 'ACCOUNT_EXISTS') {
        await status.update(ctx.app, { accountStatus: 'ACCOUNT_EXISTS' });
        return 'ACCOUNT_LOGIN_REQUIRED';
      }
      await status.update(ctx.app, { accountStatus: 'ACCOUNT_REQUIRED' });
      return 'ACCOUNT_CREATION_REQUIRED';
    default:
      break;
  }
  if (cls.accountExists) {
    await status.update(ctx.app, { accountStatus: 'ACCOUNT_EXISTS' });
    return 'ACCOUNT_LOGIN_REQUIRED';
  }
  await status.update(ctx.app, { accountStatus: 'ACCOUNT_STATUS_UNKNOWN' });
  return pause(ctx, 'HUMAN_ACTION_REQUIRED', {
    type: 'RESOLVE_ACCOUNT_STATUS',
    title: 'Help us find the right page',
    instructions: 'We could not tell whether this page needs a sign-in, a new account, or is the application itself. Look at the live browser and tell us, or navigate to the application form and choose "I am on the form".',
    payload: { options: ['HAVE_ACCOUNT', 'CREATE_ACCOUNT', 'CONTINUE'], evidence: cls.evidence },
    requiresLiveBrowser: true,
  }, 'CHECKING_ACCOUNT_STATUS');
}

async function loginRequired(ctx) {
  const p = page(ctx);
  let inspection = await freshInspection(ctx);
  let cls = classifyPage(inspection, ctx.adapter);

  // Get to the sign-in form if we are on the registration page.
  if (cls.state !== 'SIGN_IN_FORM' && cls.signInButton && cls.signInButton.isLink) {
    await clickButton(p, cls.signInButton);
    await waitForSettle(p);
    inspection = await freshInspection(ctx);
    cls = classifyPage(inspection, ctx.adapter);
  }
  if (cls.loggedIn || cls.state === 'APPLICATION_FORM') return 'ACCOUNT_VERIFIED';
  // Never put portal credentials into a Google / Microsoft / ... sign-in page.
  const providerStep = await identityProviderStep(ctx, 'CHECKING_ACCOUNT_STATUS');
  if (providerStep) return providerStep;

  const attempts = await bumpAttempt(ctx, 'login');
  if (attempts > MAX_LOGIN_ATTEMPTS + 2) return stop(ctx, 'APPLICATION_BLOCKED', 'LOGIN_FAILED');

  // 1) Password the user approved earlier in THIS session (just registered).
  // 2) Credentials saved for this portal (encrypted).
  // 3) Autopilot: the default portal password from Settings (tried once).
  const loginEmail = ctx.autopilot.portalEmail;
  const account =
    (await CompanyAccount.findOne({ user: ctx.app.user, portalHost: ctx.app.portalHost, loginEmail }).select('+encryptedPassword')) ||
    (await CompanyAccount.findOne({ user: ctx.app.user, portalHost: ctx.app.portalHost }).select('+encryptedPassword'));
  let password = sessionManager.getSecret(ctx.app._id, 'portalPassword');
  if (!password && account?.credentialSaved && account.encryptedPassword) {
    try {
      password = vault.decrypt(account.encryptedPassword, `${ctx.app.user}:${account.portalHost}`);
    } catch {
      password = null;
    }
  }
  let usedDefault = false;
  if (!password && canAutoSignIn(ctx) && !ctx.app.autoLoginTried) {
    password = await getPortalPassword(ctx.app.user);
    usedDefault = Boolean(password);
  }
  let triedAndFailed = false;
  if (password && cls.state === 'SIGN_IN_FORM' && attempts <= MAX_LOGIN_ATTEMPTS) {
    if (usedDefault) await status.update(ctx.app, { autoLoginTried: true });
    const session = sessionManager.get(ctx.app._id);
    if (session) session.verificationSince = new Date();
    try {
      await signInWithSavedCredentials(p, inspection, { loginEmail: account?.loginEmail || loginEmail, password }, ctx.adapter);
      await waitForSettle(p);
      const after = await freshInspection(ctx);
      const afterCls = classifyPage(after, ctx.adapter);
      if (afterCls.loggedIn || afterCls.state === 'APPLICATION_FORM' || afterCls.state === 'JOB_PAGE') {
        await CompanyAccount.findOneAndUpdate(
          { user: ctx.app.user, portalHost: ctx.app.portalHost, loginEmail: account?.loginEmail || loginEmail },
          { $set: { companyName: ctx.app.companyName, lastLoginAt: new Date(), status: 'ACTIVE' } },
          { upsert: true }
        );
        if (usedDefault) await status.log(ctx.app, `Signed in to ${ctx.app.companyName} with ${loginEmail}`);
        return 'ACCOUNT_VERIFIED';
      }
      const blockedStep = automatedSignInBlocked(after) ? await identityProviderStep(ctx, 'CHECKING_ACCOUNT_STATUS') : null;
      if (blockedStep) return blockedStep;
      const challenge = detectChallenge(after);
      if (challenge.blocking) return pauseForChallenge(ctx, challenge, 'CHECKING_ACCOUNT_STATUS');
      triedAndFailed = true;
    } catch (err) {
      logger.warn('Automatic sign-in failed', { applicationId: String(ctx.app._id), code: err.code });
      triedAndFailed = true;
    }
  }

  // Autopilot: no account yet for this email → create one.
  const knownAccount = account && ['ACTIVE', 'EXISTS', 'PENDING_VERIFICATION', 'PENDING_APPROVAL'].includes(account.status);
  if (triedAndFailed && usedDefault && !knownAccount && canAutoRegister(ctx) && !ctx.app.autoCreateTried) {
    await status.update(ctx.app, { accountStatus: 'ACCOUNT_REQUIRED', autoCreateTried: true });
    await status.log(ctx.app, `No ${ctx.app.companyName} account signs in with ${loginEmail} — creating one`);
    return 'ACCOUNT_CREATION_REQUIRED';
  }

  const failed = attempts > 1;
  return pause(ctx, 'ACCOUNT_LOGIN_REQUIRED', {
    type: 'SIGN_IN',
    title: `Sign in to ${ctx.app.companyName}`,
    instructions: `Open the live browser and sign in to your ${ctx.app.companyName} account yourself. Your password goes straight to the portal; Job Maxxxing does not see or store it. Click Done when you are signed in.`,
    payload: { loginEmail: account?.loginEmail || loginEmail || null },
    requiresLiveBrowser: true,
    failureMessage: failed ? 'You do not appear to be signed in yet.' : null,
  }, 'CHECKING_ACCOUNT_STATUS');
}

async function creationRequired(ctx) {
  const p = page(ctx);
  let cls = classifyPage(await freshInspection(ctx), ctx.adapter);
  const providerStep = await identityProviderStep(ctx, 'CHECKING_ACCOUNT_STATUS');
  if (providerStep) return providerStep;
  if (cls.state !== 'REGISTRATION_FORM') {
    const target = cls.createButton || cls.createLink;
    if (target) {
      await clickButton(p, target);
      await waitForSettle(p);
      cls = classifyPage(await freshInspection(ctx), ctx.adapter);
      const afterClick = await identityProviderStep(ctx, 'CHECKING_ACCOUNT_STATUS');
      if (afterClick) return afterClick;
    }
  }
  if (cls.state !== 'REGISTRATION_FORM') {
    return pause(ctx, 'HUMAN_ACTION_REQUIRED', {
      type: 'NAVIGATE_TO_FORM',
      title: 'Open the registration page',
      instructions: 'We could not find the account registration form. In the live browser, open the page where you create an account, then click Done.',
      payload: { target: 'REGISTRATION' },
      requiresLiveBrowser: true,
    }, 'ACCOUNT_CREATION_REQUIRED');
  }
  return 'FILLING_ACCOUNT_DETAILS';
}

async function fillAccountDetails(ctx) {
  const p = page(ctx);
  const prep = await accountCreation.prepare(p, {
    profile: ctx.profile,
    adapter: ctx.adapter,
    accountEmail: ctx.user.email,
    portalEmail: ctx.autopilot.portalEmail,
    memory: ctx.memory,
    companyName: ctx.app.companyName,
    autopilot: ctx.autopilot,
  });
  const docs = await upsertDetectedFields(ctx.app, 'REGISTRATION', prep.fillResults.map((r) => r.field));
  for (const { field, mapping, value } of prep.fillResults) {
    const doc = docs.get(field.fieldId);
    Object.assign(doc, {
      profileKey: mapping.profileKey,
      confidence: mapping.confidence,
      status: mapping.status || 'NEEDS_USER_INPUT',
      reason: mapping.reason,
      proposedValue: mapping.proposedValue,
      value: field.controlType === 'password' ? null : value ?? null,
      sensitive: mapping.sensitive,
      isDeclaration: mapping.isDeclaration,
      declarationText: mapping.declarationText,
      requiresConfirmation: mapping.requiresConfirmation,
    });
    await doc.save();
  }
  const challenge = detectChallenge(prep.inspection);
  const loginEmail = ctx.autopilot.portalEmail;
  const decisionKeys = ['password', 'passwordConfirm', 'profileVisibility', 'jobAlertsOptIn', 'careerUpdatesOptIn', 'termsAcceptance'];
  const blockers = prep.fillResults
    .filter((r) => r.mapping.status && !['FILLED', 'NEEDS_USER_CONFIRMATION', 'OPTIONAL_NOT_FILLED'].includes(r.mapping.status) && !['password', 'passwordConfirm'].includes(r.mapping.profileKey) && r.field.required !== false)
    .map((r) => ({ label: r.field.label, reason: r.mapping.reason }));
  const unconfirmed = prep.fillResults.filter((r) => r.mapping.status === 'NEEDS_USER_CONFIRMATION' && !decisionKeys.includes(r.mapping.profileKey));

  sessionManager.get(ctx.app._id).registrationRules = prep.passwordRules;
  await supersedeApprovals(ctx.app._id, 'APPROVE_REGISTRATION');

  // Autopilot: register with the portal email + password from Settings.
  ctx.autoRegTries = (ctx.autoRegTries || 0) + 1;
  if (canAutoRegister(ctx) && blockers.length === 0 && unconfirmed.length === 0 && ctx.autoRegTries <= 2) {
    let password = await getPortalPassword(ctx.app.user);
    let generated = false;
    if (!password || !validatePassword(password, prep.passwordRules).valid) {
      password = generatePassword(prep.passwordRules);
      generated = true;
    }
    sessionManager.setSecret(ctx.app._id, 'portalPassword', password); // memory only until saved encrypted
    const visibility = pickVisibility(prep.choices.visibilityOptions, ctx.autopilot.defaultVisibility);
    await recordAutoApproval(ctx, 'APPROVE_REGISTRATION', {
      title: `${ctx.app.companyName} account created by autopilot`,
      payload: { loginEmail, passwordRules: prep.passwordRules, choices: prep.choices, generatedPassword: generated },
      response: {
        profileVisibility: visibility,
        jobAlertsOptIn: false,
        careerUpdatesOptIn: false,
        acceptTerms: Boolean(prep.choices.termsLabel),
        saveCredentials: true,
      },
    });
    await status.log(ctx.app, `Creating your ${ctx.app.companyName} account with ${loginEmail}`);
    if (generated) {
      await notify(ctx.app.user, {
        applicationId: ctx.app._id,
        type: 'INFO',
        title: `${ctx.app.companyName}: new portal password`,
        message: `This portal did not accept your usual portal password, so the bot created one that meets its rules and saved it (encrypted). You can view it under Settings → Portal accounts.`,
      });
    }
    // A CAPTCHA on the registration form is the one thing left for you.
    if (challenge.blocking && challenge.embedded) return pauseForChallenge(ctx, challenge, 'ACCOUNT_SUBMISSION_PENDING');
    return 'ACCOUNT_SUBMISSION_PENDING';
  }

  return pause(ctx, 'ACCOUNT_REVIEW_REQUIRED', {
    type: 'APPROVE_REGISTRATION',
    title: `Review your new ${ctx.app.companyName} account`,
    instructions: 'Check the details below, choose a password (or approve a generated one), pick your profile visibility and notification preferences, and read the terms. Nothing is submitted until you approve.',
    payload: {
      loginEmail,
      passwordRules: prep.passwordRules,
      choices: prep.choices,
      fields: prep.fillResults.map((r) => ({ label: r.field.label, section: r.field.section, status: r.mapping.status, value: r.field.controlType === 'password' ? null : r.value ?? null, reason: r.mapping.reason, required: r.field.required })),
      blockers,
      embeddedChallenge: challenge.blocking && challenge.embedded ? challenge.type : null,
      previousErrors: ctx.registrationErrors || [],
    },
    requiresLiveBrowser: Boolean(challenge.blocking && challenge.embedded),
  }, 'ACCOUNT_SUBMISSION_PENDING');
}

async function submitAccount(ctx) {
  const p = page(ctx);
  const loginEmail = ctx.autopilot.portalEmail;
  let account = await CompanyAccount.findOne({ user: ctx.app.user, portalHost: ctx.app.portalHost, loginEmail });
  const approval = await latestApproval(ctx.app._id, 'APPROVE_REGISTRATION');
  if (!approval) return 'FILLING_ACCOUNT_DETAILS';
  const decision = approval.response;
  const password = sessionManager.getSecret(ctx.app._id, 'portalPassword');

  let alreadyClicked = account && account.status === 'REGISTRATION_SUBMITTED';
  if (alreadyClicked) {
    // Re-evaluating after a pause: only click again if the form is clearly
    // still there (registration did not go through).
    const outcome = inspectRegistrationOutcome(await freshInspection(ctx), ctx.adapter);
    const formBack = classifyPage(ctx.inspection, ctx.adapter).state === 'REGISTRATION_FORM';
    if (formBack && ['CHALLENGE', 'VALIDATION_ERROR', 'UNKNOWN'].includes(outcome.outcome)) {
      alreadyClicked = false;
    } else {
      return handleRegistrationOutcome(ctx, account, outcome, decision);
    }
  }

  if (!password) {
    // Session was lost after approval; the password was never stored.
    await status.recordError(ctx.app, 'SESSION_LOST', 'Please review and approve the registration again.');
    return 'ACCOUNT_CREATION_REQUIRED';
  }

  account = await CompanyAccount.findOneAndUpdate(
    { user: ctx.app.user, portalHost: ctx.app.portalHost, loginEmail },
    {
      $set: {
        companyName: ctx.app.companyName,
        status: 'REGISTRATION_SUBMITTED',
        registrationSubmittedAt: new Date(),
        createdByApplication: ctx.app._id,
        profileVisibility: decision.profileVisibility || null,
        marketingOptIns: { jobAlerts: Boolean(decision.jobAlertsOptIn), careerUpdates: Boolean(decision.careerUpdatesOptIn) },
        termsAcceptedAt: decision.acceptTerms ? new Date() : null,
      },
    },
    { upsert: true, new: true }
  );
  await status.update(ctx.app, { companyAccount: account._id });

  const fields = await ApplicationField.find({ application: ctx.app._id, phase: 'REGISTRATION' });
  const session = sessionManager.get(ctx.app._id);
  if (session) session.verificationSince = new Date();
  try {
    await accountCreation.submit(p, { fields, decision, password, adapter: ctx.adapter });
  } catch (err) {
    await CompanyAccount.updateOne({ _id: account._id }, { $set: { status: 'UNKNOWN', registrationSubmittedAt: null } });
    if (err instanceof FillError) {
      ctx.registrationErrors = [err.message];
      return 'FILLING_ACCOUNT_DETAILS';
    }
    throw err;
  }
  const outcome = inspectRegistrationOutcome(await freshInspection(ctx), ctx.adapter);
  return handleRegistrationOutcome(ctx, account, outcome, decision);
}

async function saveCredentialsIfOptedIn(ctx, account, decision) {
  if (!decision.saveCredentials) return;
  const password = sessionManager.getSecret(ctx.app._id, 'portalPassword');
  if (!password) return;
  await CompanyAccount.updateOne(
    { _id: account._id },
    { $set: { credentialSaved: true, encryptedPassword: vault.encrypt(password, `${ctx.app.user}:${account.portalHost}`) } }
  );
}

async function handleRegistrationOutcome(ctx, account, outcome, decision) {
  switch (outcome.outcome) {
    case 'CREATED':
    case 'LOGGED_IN':
      await CompanyAccount.updateOne({ _id: account._id }, { $set: { status: 'ACTIVE', verifiedAt: new Date() } });
      await saveCredentialsIfOptedIn(ctx, account, decision);
      await status.update(ctx.app, { accountStatus: 'ACCOUNT_EXISTS' });
      return 'ACCOUNT_CREATED';
    case 'EMAIL_VERIFICATION_REQUIRED':
    case 'OTP_REQUIRED':
      await CompanyAccount.updateOne({ _id: account._id }, { $set: { status: 'PENDING_VERIFICATION' } });
      await saveCredentialsIfOptedIn(ctx, account, decision);
      await status.update(ctx.app, { accountStatus: 'ACCOUNT_EXISTS' });
      return pauseForChallenge(ctx, { type: outcome.outcome === 'OTP_REQUIRED' ? 'OTP' : 'EMAIL_VERIFICATION' }, 'CHECKING_ACCOUNT_STATUS');
    case 'PENDING_APPROVAL':
      await CompanyAccount.updateOne({ _id: account._id }, { $set: { status: 'PENDING_APPROVAL' } });
      await status.update(ctx.app, { accountStatus: 'ACCOUNT_EXISTS' });
      return pause(ctx, 'HUMAN_ACTION_REQUIRED', {
        type: 'CONFIRM_REGISTRATION_OUTCOME',
        title: 'Account waiting for company approval',
        instructions: `${ctx.app.companyName} has to approve the new account first. When you receive their approval, click Done to continue the application.`,
        payload: { outcome: 'PENDING_APPROVAL' },
      }, 'CHECKING_ACCOUNT_STATUS');
    case 'DUPLICATE':
      await CompanyAccount.updateOne({ _id: account._id }, { $set: { status: 'EXISTS', registrationSubmittedAt: null } });
      await status.recordError(ctx.app, 'ACCOUNT_ALREADY_EXISTS');
      await status.update(ctx.app, { accountStatus: 'ACCOUNT_EXISTS' });
      sessionManager.deleteSecret(ctx.app._id, 'portalPassword'); // that password belongs to no account
      return 'ACCOUNT_LOGIN_REQUIRED';
    case 'VALIDATION_ERROR':
      await CompanyAccount.updateOne({ _id: account._id }, { $set: { status: 'UNKNOWN', registrationSubmittedAt: null } });
      await status.recordError(ctx.app, 'REGISTRATION_VALIDATION_ERROR');
      ctx.registrationErrors = outcome.errors;
      return 'FILLING_ACCOUNT_DETAILS';
    case 'CHALLENGE':
      if (outcome.challenge?.embedded || classifyPage(ctx.inspection, ctx.adapter).state === 'REGISTRATION_FORM') {
        await CompanyAccount.updateOne({ _id: account._id }, { $set: { status: 'UNKNOWN', registrationSubmittedAt: null } });
      }
      return pauseForChallenge(ctx, outcome.challenge || { type: 'BOT_INTERSTITIAL' }, 'ACCOUNT_SUBMISSION_PENDING');
    default:
      return pause(ctx, 'HUMAN_ACTION_REQUIRED', {
        type: 'CONFIRM_REGISTRATION_OUTCOME',
        title: 'Did the account get created?',
        instructions: 'The portal did not clearly confirm the registration. Look at the live browser and tell us whether the account was created. We will not register again automatically.',
        payload: { outcome: 'UNKNOWN', errors: outcome.errors, options: ['SUCCEEDED', 'FAILED'] },
        requiresLiveBrowser: true,
      }, 'CHECKING_ACCOUNT_STATUS');
  }
}

async function accountCreated(ctx) {
  const cls = classifyPage(await freshInspection(ctx), ctx.adapter);
  if (cls.loggedIn || cls.state === 'APPLICATION_FORM') {
    await status.update(ctx.app, { accountVerified: true });
    return 'ACCOUNT_VERIFIED';
  }
  return 'CHECKING_ACCOUNT_STATUS';
}

async function accountVerified(ctx) {
  await status.update(ctx.app, { accountVerified: true });
  return 'OPENING_JOB_APPLICATION';
}

async function openJobApplication(ctx) {
  const p = page(ctx);
  // "You have already applied" can appear on the current page, after
  // navigating, or only after pressing Apply — check at every point.
  const duplicateCheck = async () => {
    if (!ctx.adapter.duplicateApplicationText.some((re) => re.test(ctx.inspection.text))) return null;
    if (await justCompleted(ctx, 'DUPLICATE_APPLICATION_WARNING')) return null;
    if (ctx.autopilot.authorizeSubmission) {
      // Autopilot never applies twice to the same job by itself.
      await status.log(ctx.app, 'The portal says you already applied for this job — stopped');
      return stop(ctx, 'APPLICATION_BLOCKED', 'DUPLICATE_APPLICATION_WARNING');
    }
    await status.recordError(ctx.app, 'DUPLICATE_APPLICATION_WARNING');
    return pause(ctx, 'HUMAN_ACTION_REQUIRED', {
      type: 'DUPLICATE_APPLICATION_WARNING',
      title: 'You may have already applied',
      instructions: 'The portal says you may already have applied for this job. Check the live browser. Continue only if you are sure you want to apply again.',
      payload: { options: ['CONTINUE', 'STOP'] },
      requiresLiveBrowser: true,
    }, 'DETECTING_FORM_FIELDS');
  };

  await waitForSettle(p, 8000);
  let inspection = await freshInspection(ctx);
  let expired = await portalSessionErrorStep(ctx, 'OPENING_JOB_APPLICATION');
  if (expired) return expired;
  inspection = ctx.inspection;
  let cls = classifyPage(inspection, ctx.adapter);
  let dup = await duplicateCheck();
  if (dup) return dup;
  // Already on the job (press its Apply button) or on a sign-in form: stay on
  // this page. Re-opening the address would lose the portal's own flow.
  const stay = cls.state === 'APPLICATION_FORM' || cls.state === 'SIGN_IN_FORM' || (cls.state === 'JOB_PAGE' && cls.applyButton);
  if (!stay) {
    const url = jobUrl(ctx);
    if (!url) return stop(ctx, 'APPLICATION_FAILED', 'SESSION_ONLY_LINK');
    await p.goto(url, { waitUntil: 'domcontentloaded' });
    await waitForSettle(p);
    inspection = await freshInspection(ctx);
    expired = await portalSessionErrorStep(ctx, 'OPENING_JOB_APPLICATION');
    if (expired) return expired;
    inspection = ctx.inspection;
    cls = classifyPage(inspection, ctx.adapter);
  }
  const challenge = detectChallenge(inspection);
  if (challenge.blocking && !challenge.embedded) return pauseForChallenge(ctx, challenge, 'OPENING_JOB_APPLICATION', { stillThere: await justCompleted(ctx, 'COMPLETE_CHALLENGE') });
  dup = await duplicateCheck();
  if (dup) return dup;

  for (let i = 0; i < 2 && cls.state === 'JOB_PAGE' && cls.applyButton; i += 1) {
    await clickButton(p, cls.applyButton);
    await waitForSettle(p);
    inspection = await freshInspection(ctx);
    cls = classifyPage(inspection, ctx.adapter);
  }
  dup = await duplicateCheck();
  if (dup) return dup;
  if (cls.state === 'APPLICATION_FORM') return 'DETECTING_FORM_FIELDS';
  if (cls.state === 'SIGN_IN_FORM') {
    await status.update(ctx.app, { accountStatus: 'ACCOUNT_EXISTS', accountVerified: false });
    return 'ACCOUNT_LOGIN_REQUIRED';
  }
  if (cls.state === 'REGISTRATION_FORM') return 'CHECKING_ACCOUNT_STATUS';
  return pause(ctx, 'HUMAN_ACTION_REQUIRED', {
    type: 'NAVIGATE_TO_FORM',
    title: 'Open the application form',
    instructions: 'We could not find the application form on this page. In the live browser, open the job application form, then click Done.',
    payload: { target: 'APPLICATION' },
    requiresLiveBrowser: true,
  }, 'DETECTING_FORM_FIELDS');
}

// Clicks "Add" in repeatable sections until there is one block per profile
// record (employment, languages, aircraft...). Never adds more than needed.
async function expandRepeatableSections(ctx, inspection) {
  const p = page(ctx);
  const profile = ctx.profile;
  const add = profile.additional || {};
  const needed = {
    work: (profile.employmentHistory || []).length,
    language: (profile.languages || []).length,
    aircraft: profile.aviation?.isExperiencedPilot ? (profile.aviation.aircraft || []).length : 0,
    cadet: profile.aviation?.isCadetApplicant ? (profile.aviation.cadetEvaluations || []).length : 0,
    // One block if the profile has anything for it
    achievements: add.professionalAchievements || add.extracurricularAcademicProfessional || add.hobbiesInterests ? 1 : 0,
    // Always one block: "Willing to Relocate" is usually required, and if the
    // profile has no answer the field is shown to the user to decide.
    mobility: 1,
  };
  const sectionRe = {
    work: /work experience|employment|professional experience/i,
    language: /language/i,
    aircraft: /aircraft|flying experience/i,
    cadet: /cadet|evaluation history/i,
    achievements: /achievement|extra ?curricular/i,
    mobility: /mobility|relocat/i,
  };
  let changed = false;
  for (const group of Object.keys(needed)) {
    const groupFields = inspection.fields.filter((f) => sectionRe[group].test(f.sectionBase || f.section));
    const have = groupFields.length ? Math.max(...groupFields.map((f) => f.instance)) + 1 : 0;
    // The Add button must belong to this section (a page has one plain "Add"
    // per section), unless its text names the group ("Add language").
    const addBtn =
      inspection.buttons.find((b) => sectionRe[group].test(b.section) && (/^[^a-z0-9]*add\b/i.test(b.text) || ctx.adapter.addButtons[group]?.test(b.text))) ||
      inspection.buttons.find((b) => ctx.adapter.addButtons[group]?.test(b.text) && sectionRe[group].test(b.text));
    const toAdd = Math.min(needed[group] - have, 10);
    if (have === 0 && needed[group] === 0) continue;
    if (toAdd > 0 && addBtn) {
      for (let i = 0; i < toAdd; i += 1) {
        await clickButton(p, addBtn);
        await p.waitForTimeout(300);
      }
      changed = true;
    }
    // Pilot / cadet blocks that say "Only applicable for ..." and do not apply
    // to this user: remove them, as the form instructs, so their required
    // fields do not block the application.
    if (['aircraft', 'cadet'].includes(group) && needed[group] === 0 && have > 0) {
      const notes = Object.entries(inspection.sectionNotes || {}).filter(([s]) => sectionRe[group].test(s)).flatMap(([, n]) => n);
      const removeBtns = inspection.buttons.filter((b) => sectionRe[group].test(b.section) && ctx.adapter.removeButton.test(b.text));
      if (removeBtns.length && notes.some((n) => /only applicable/i.test(n))) {
        for (const btn of removeBtns.reverse()) {
          await clickButton(p, btn);
          await p.waitForTimeout(300);
        }
        changed = true;
      }
    }
    // "Remove the work experience section if you have no work experience"
    if (group === 'work' && needed.work === 0 && have > 0 && ctx.adapter.workSectionRemovalInstruction) {
      const notes = Object.entries(inspection.sectionNotes || {}).filter(([s]) => sectionRe.work.test(s)).flatMap(([, n]) => n);
      const removeBtn = inspection.buttons.find((b) => sectionRe.work.test(b.section) && ctx.adapter.removeButton.test(b.text));
      if (removeBtn && notes.some((n) => ctx.adapter.workSectionRemovalInstruction.test(n))) {
        await clickButton(p, removeBtn);
        await p.waitForTimeout(300);
        changed = true;
      }
    }
  }
  return changed;
}

async function detectFormFields(ctx) {
  let inspection = await freshInspection(ctx);
  // Collapsed sections hide their fields; open them all first (harmless UI action).
  const expandAll = inspection.buttons.find((b) => /^[^a-z0-9]*expand all( sections)?$/i.test(b.text));
  if (expandAll) {
    await clickButton(page(ctx), expandAll);
    await page(ctx).waitForTimeout(300);
    inspection = await freshInspection(ctx);
  }
  if (await expandRepeatableSections(ctx, inspection)) inspection = await freshInspection(ctx);
  if (inspection.fields.length === 0) {
    return pause(ctx, 'HUMAN_ACTION_REQUIRED', {
      type: 'NAVIGATE_TO_FORM',
      title: 'Open the application form',
      instructions: 'No form fields were found. In the live browser, open the job application form, then click Done.',
      payload: { target: 'APPLICATION' },
      requiresLiveBrowser: true,
    }, 'DETECTING_FORM_FIELDS');
  }
  await upsertDetectedFields(ctx.app, 'APPLICATION', inspection.fields);
  await status.recomputeCounts(ctx.app._id);
  return 'MAPPING_PROFILE_DATA';
}

// Custom dropdowns whose choices only appear when opened: open each once and
// read its choices, so the bot can pick a real one and the website can show
// the same list as the portal. Choices read earlier are reused.
async function withDropdownChoices(ctx, detectedFields, phase = 'APPLICATION') {
  const pending = detectedFields.filter((f) => f.controlType === 'combobox' && f.optionsUnknown);
  if (!pending.length) return 0;
  const stored = new Map(
    (await ApplicationField.find({ application: ctx.app._id, phase, optionsProbed: true }, 'fieldId options').lean()).map((d) => [d.fieldId, d.options])
  );
  let opened = 0;
  for (const f of pending) {
    let opts = stored.get(f.fieldId) || null;
    if (!opts && opened < 25) {
      opened += 1;
      opts = await probeOptions(page(ctx), f).catch(() => null);
    }
    if (opts && opts.length) Object.assign(f, { options: opts, optionsProbed: true, optionsUnknown: false });
  }
  return opened;
}

// Applies mapping results to field documents, keeping the user's earlier
// decisions. Returns the fields that should be filled now.
async function applyMappings(ctx, detectedFields) {
  await withDropdownChoices(ctx, detectedFields);
  const documents = await selectedDocuments(ctx.app);
  const freshApp = await Application.findById(ctx.app._id).lean();
  let relativesDecision = freshApp.relativesDecision;
  if (!relativesDecision) {
    // The user answered "relatives working at <company>?" before.
    const learned = memoryService.findRelatives(ctx.memory, ctx.app.companyName);
    if (learned?.value && typeof learned.value.hasRelative === 'boolean') {
      relativesDecision = { hasRelative: learned.value.hasRelative, relatives: learned.value.relatives || [], decidedAt: new Date() };
      await Application.updateOne({ _id: ctx.app._id }, { $set: { relativesDecision } });
      await memoryService.markUsed([learned._id]);
    }
  }
  const mapped = mapFields(detectedFields, ctx.profile, {
    phase: 'APPLICATION',
    adapter: ctx.adapter,
    documents,
    relativesDecision,
    sectionNotes: ctx.inspection?.sectionNotes || {},
    accountEmail: ctx.user.email,
    memory: ctx.memory || [],
    companyName: ctx.app.companyName,
    autopilot: ctx.autopilot,
  });
  const existing = await ApplicationField.find({ application: ctx.app._id, phase: 'APPLICATION' }).select('+fillPlan');
  const byId = new Map(existing.map((d) => [d.fieldId, d]));
  const toFill = [];
  const usedMemory = [];
  for (const { field, mapping } of mapped) {
    const doc = byId.get(field.fieldId);
    if (!doc) continue;
    if (field.optionsProbed && field.options?.length) Object.assign(doc, { options: field.options, optionsProbed: true, optionsUnknown: false });
    doc.learnable = Boolean(mapping.learnable);
    doc.filledFromMemory = Boolean(mapping.fromMemory && mapping.plan === 'FILL');
    doc.profileKey = mapping.profileKey;
    doc.confidence = mapping.confidence;
    doc.sensitive = mapping.sensitive;
    doc.isDeclaration = mapping.isDeclaration;
    doc.declarationText = mapping.declarationText;
    doc.group = mapping.group;
    doc.requiresConfirmation = mapping.requiresConfirmation;
    doc.proposedValue = mapping.proposedValue;
    doc.fillPlan = mapping.fill && mapping.fill.kind === 'file' ? { kind: 'file', documentId: mapping.fill.documentId, name: mapping.fill.name } : mapping.fill;

    if (doc.skippedByUser) {
      doc.status = 'OPTIONAL_NOT_FILLED';
    } else if (doc.userProvided && doc.value) {
      // Re-apply what the user typed before (e.g. after a session restart).
      toFill.push({ doc, fill: fillFromStored(doc) });
    } else if (doc.confirmedByUser && mapping.fill) {
      toFill.push({ doc, fill: mapping.fill });
    } else if (mapping.plan === 'FILL' && mapping.fill) {
      toFill.push({ doc, fill: { ...mapping.fill, note: mapping.reason } });
      if (mapping.fromMemory && mapping.memoryId) usedMemory.push(mapping.memoryId);
    } else {
      doc.status = mapping.status || 'NEEDS_USER_INPUT';
      doc.reason = mapping.reason;
      if (mapping.fromMemory && mapping.memoryId) {
        // You chose "leave blank" for this question before: it is left blank again.
        usedMemory.push(mapping.memoryId);
        doc.skippedByUser = true;
        doc.remembered = true;
        doc.reason = 'Left blank, as you chose before';
      }
    }
    await doc.save();
  }
  await memoryService.markUsed(usedMemory);
  return toFill;
}

function fillFromStored(doc) {
  if (doc.controlType === 'checkbox') return { kind: 'check', checked: doc.value === 'true' };
  if (['select', 'radio'].includes(doc.controlType)) {
    const option = (doc.options || []).find((o) => o.label === doc.value || o.value === doc.value);
    return option ? { kind: 'option', option } : null;
  }
  if (doc.controlType === 'file') return doc.fillPlan;
  return { kind: 'text', text: doc.value };
}

async function performFill(ctx, doc, fill) {
  const p = page(ctx);
  sessionManager.markBotFill(ctx.app._id);
  try {
    let value;
    if (fill.kind === 'file') {
      const documents = await selectedDocuments(ctx.app);
      const all = [documents.resume, documents.coverLetter, ...documents.additional].filter(Boolean);
      const d = all.find((x) => String(x._id) === String(fill.documentId));
      if (!d) throw new FillError('FILE_UPLOAD_FAILED', 'The selected document is no longer available');
      value = await uploadDocument(p, doc, { kind: 'file', filePath: d.filePath, name: d.originalName, mimeType: d.mimeType });
    } else {
      value = await fillField(p, doc, fill);
    }
    doc.status = 'FILLED';
    doc.value = value === null || value === undefined ? null : String(value).slice(0, 2000);
    doc.reason = doc.userProvided ? 'Completed by you' : doc.confirmedByUser ? 'Confirmed by you' : fill.note || 'Filled from your profile';
    doc.validationMessage = null;
  } catch (err) {
    const code = err.code || 'INTERNAL_ERROR';
    doc.reason = err instanceof FillError ? err.message : 'Could not fill this field';
    if (code === 'UNSUPPORTED_CUSTOM_INPUT') doc.status = 'UNSUPPORTED_FIELD';
    else if (['DROPDOWN_OPTION_UNAVAILABLE', 'FILE_TYPE_REJECTED', 'FILE_SIZE_REJECTED', 'FILE_UPLOAD_FAILED'].includes(code)) doc.status = 'NEEDS_USER_INPUT';
    else doc.status = 'VALIDATION_ERROR';
    if (code === 'SESSION_LOST' || /Target (page|closed)|has been closed/i.test(err.message || '')) throw err;
  }
  doc.lastValidatedAt = new Date();
  await doc.save();
}

async function mapProfileData(ctx) {
  if (!ctx.inspection || ctx.inspection.fields.length === 0) await freshInspection(ctx);
  const documents = await selectedDocuments(ctx.app);
  const hasResumeField = ctx.inspection.fields.some((f) => f.controlType === 'file' && /resume|\bcv\b/i.test(f.label));
  if (hasResumeField && !documents.resume) {
    return pause(ctx, 'DOCUMENT_UPLOAD_REQUIRED', {
      type: 'SELECT_DOCUMENT',
      title: 'Choose a resume',
      instructions: 'This application needs a resume and none is selected or set as default. Upload one under Profile → Documents or pick one here.',
      payload: { category: 'RESUME' },
    }, 'MAPPING_PROFILE_DATA');
  }
  ctx.toFill = await applyMappings(ctx, ctx.inspection.fields);
  return 'FILLING_APPLICATION';
}

async function fillApplication(ctx) {
  if (!ctx.toFill) ctx.toFill = await applyMappings(ctx, (await freshInspection(ctx)).fields);
  for (const { doc, fill } of ctx.toFill) {
    if (fill) await performFill(ctx, doc, fill);
  }
  ctx.toFill = null;
  await handleRevealedFields(ctx);

  await status.recomputeCounts(ctx.app._id);
  const problems = await readinessProblems(ctx.app._id, 'APPLICATION');
  if (problems.length) return pauseForManualInput(ctx, problems);
  return 'VALIDATING_APPLICATION';
}

// Answers can reveal conditional fields (e.g. "Serving notice: Yes" shows
// "Serving notice since", "Passport: Yes" shows "Passport expiry date").
// Re-read the form and handle new fields, twice at most. Returns how many.
async function handleRevealedFields(ctx) {
  let total = 0;
  for (let pass = 0; pass < 2; pass += 1) {
    const inspection = await freshInspection(ctx);
    const known = new Set((await ApplicationField.find({ application: ctx.app._id, phase: 'APPLICATION' }, 'fieldId').lean()).map((f) => f.fieldId));
    const fresh = inspection.fields.filter((f) => !known.has(f.fieldId));
    if (fresh.length === 0) break;
    total += fresh.length;
    await upsertDetectedFields(ctx.app, 'APPLICATION', fresh);
    const more = await applyMappings(ctx, fresh);
    for (const { doc, fill } of more) if (fill) await performFill(ctx, doc, fill);
  }
  return total;
}

async function pauseForManualInput(ctx, problems, note = null) {
  const counts = await status.recomputeCounts(ctx.app._id);
  return pause(ctx, 'MANUAL_INPUT_REQUIRED', {
    type: 'MANUAL_FIELDS',
    title: problems.length === 1 ? '1 field needs your attention' : `${problems.length} fields need your attention`,
    instructions: 'Some fields could not be filled with confidence, or need your confirmation. Complete them below or directly in the live browser, then click Continue.',
    payload: { problems: problems.slice(0, 100), counts, note },
  }, 'VALIDATING_APPLICATION');
}

async function validateApplication(ctx) {
  const p = page(ctx);
  await rescanFields(p, ctx.app._id, 'APPLICATION');
  // Answers the user gave for new questions (here or in the live browser)
  // go into the bot's memory for next time.
  await memoryService.learnFromFields(ctx.app);
  // The user's answers may have revealed more fields.
  if (await handleRevealedFields(ctx)) await status.recomputeCounts(ctx.app._id);
  const problems = await readinessProblems(ctx.app._id, 'APPLICATION');
  if (problems.length) return pauseForManualInput(ctx, problems);

  const fields = await ApplicationField.find({ application: ctx.app._id, phase: 'APPLICATION' }).sort({ createdAt: 1 }).lean();
  const docs = await selectedDocuments(ctx.app);
  const counts = await status.recomputeCounts(ctx.app._id);
  await supersedeApprovals(ctx.app._id, 'APPROVE_SUBMISSION');
  const payload = {
    counts,
    documents: { resume: docs.resume?.label || null, coverLetter: docs.coverLetter?.label || null, additional: docs.additional.map((d) => d.label) },
    fields: fields.map((f) => ({
      id: f._id,
      section: f.section,
      label: f.label,
      value: f.controlType === 'password' ? null : f.sensitive && ctx.autopilot.authorizeSubmission ? '•••• (sensitive)' : f.value,
      status: f.status,
      required: f.required,
      sensitive: f.sensitive,
    })),
  };
  if (ctx.autopilot.authorizeSubmission) {
    await recordAutoApproval(ctx, 'APPROVE_SUBMISSION', { title: `Application to ${ctx.app.companyName} submitted by autopilot`, payload, response: {} });
    await status.log(ctx.app, 'Every field is complete — submitting under your Autopilot authorisation');
    return 'SUBMISSION_PENDING';
  }
  return pause(ctx, 'APPLICATION_REVIEW_REQUIRED', {
    type: 'APPROVE_SUBMISSION',
    title: 'Review and approve your application',
    instructions: 'This is exactly what will be sent. Check every value. The application is submitted only when you click Approve and submit.',
    payload,
  }, 'SUBMISSION_PENDING');
}

async function finalCheckBeforeSubmit(ctx) {
  if (ctx.app.submitAttemptedAt) return 'SUBMITTING_APPLICATION';
  if (!(await latestApproval(ctx.app._id, 'APPROVE_SUBMISSION'))) return 'VALIDATING_APPLICATION';

  const p = page(ctx);
  await rescanFields(p, ctx.app._id, 'APPLICATION');
  const problems = await readinessProblems(ctx.app._id, 'APPLICATION');
  if (problems.length) return pauseForManualInput(ctx, problems, 'Something changed on the form after your review. Please check these fields and approve again.');

  const challenge = detectChallenge(await freshInspection(ctx));
  if (challenge.blocking && challenge.embedded && !(await justCompleted(ctx, 'COMPLETE_CHALLENGE'))) {
    return pauseForChallenge(ctx, challenge, 'SUBMITTING_APPLICATION');
  }
  return 'SUBMITTING_APPLICATION';
}

async function maskedSnapshot(applicationId) {
  const fields = await ApplicationField.find({ application: applicationId, phase: 'APPLICATION', status: 'FILLED' }).lean();
  return fields.map((f) => ({
    section: f.section,
    label: f.label,
    value: f.sensitive ? '•••• (sensitive)' : f.controlType === 'checkbox' ? (f.value === 'true' ? 'Ticked' : 'Not ticked') : String(f.value ?? '').slice(0, 300),
  }));
}

async function submitApplication(ctx) {
  const p = page(ctx);
  const session = sessionManager.get(ctx.app._id);

  if (!ctx.app.submitAttemptedAt) {
    if (!(await latestApproval(ctx.app._id, 'APPROVE_SUBMISSION'))) return 'VALIDATING_APPLICATION';
    const inspection = await freshInspection(ctx);
    const button = findButton(inspection, ctx.adapter.submitButton);
    if (!button) {
      await status.update(ctx.app, { submitAttemptedAt: new Date(), submissionStatus: 'SUBMISSION_PENDING' });
      return pause(ctx, 'HUMAN_ACTION_REQUIRED', {
        type: 'RESOLVE_SUBMISSION',
        title: 'Press Submit in the live browser',
        instructions: 'We could not identify the Submit button safely. In the live browser, press the portal\'s Submit button yourself, then click Done. We will then check the result.',
        payload: {},
        requiresLiveBrowser: true,
      }, 'SUBMITTING_APPLICATION');
    }
    // Duplicate prevention: persist BEFORE clicking.
    const snapshot = await maskedSnapshot(ctx.app._id);
    await status.update(ctx.app, {
      submitAttemptedAt: new Date(),
      submitIdempotencyKey: `${ctx.app._id}:${Date.now()}`,
      submissionStatus: 'SUBMISSION_PENDING',
      submittedSnapshot: snapshot,
    });
    const before = inspection.fields.length;
    try {
      await pressSubmit(session, p, button);
    } catch (err) {
      logger.warn('Submit click/settle failed', { applicationId: String(ctx.app._id), err: err.message });
      await status.update(ctx.app, { submissionStatus: 'SUBMISSION_OUTCOME_UNKNOWN' });
      return finishUnknown(ctx, 'SUBMISSION_TIMEOUT');
    }
    const { inspection: after, result } = await inspectAfterSubmit(p, ctx.adapter, before);
    ctx.inspection = after;
    return handleSubmissionResult(ctx, result);
  }

  // Already pressed earlier: only evaluate, never press again.
  const { inspection: after, result } = await inspectAfterSubmit(p, ctx.adapter, ctx.app.counts?.detected || 0);
  ctx.inspection = after;
  if (result.outcome === 'UNKNOWN' && classifyPage(after, ctx.adapter).state === 'APPLICATION_FORM' && !(await justCompleted(ctx, 'RESOLVE_SUBMISSION'))) {
    return pause(ctx, 'HUMAN_ACTION_REQUIRED', {
      type: 'RESOLVE_SUBMISSION',
      title: 'Check the submission',
      instructions: 'The form is still on screen and the portal has not confirmed the application. Look at the live browser: if it needs you to press Submit again (for example after a verification), press it yourself, then click Done.',
      payload: {},
      requiresLiveBrowser: true,
    }, 'SUBMITTING_APPLICATION');
  }
  return handleSubmissionResult(ctx, result);
}

async function finishUnknown(ctx, code) {
  await status.recordError(ctx.app, code);
  const gmail = await gmailConnected(ctx.app.user);
  await status.update(ctx.app, {
    submissionStatus: 'SUBMISSION_OUTCOME_UNKNOWN',
    emailStatus: gmail ? 'AWAITING_CONFIRMATION_EMAIL' : 'STATUS_UNCERTAIN',
    emailTrackingStartedAt: gmail ? new Date() : null,
  });
  return stop(ctx, 'APPLICATION_OUTCOME_UNKNOWN');
}

async function handleSubmissionResult(ctx, result) {
  switch (result.outcome) {
    case 'CONFIRMED':
      await status.update(ctx.app, {
        submissionStatus: 'SUBMISSION_CONFIRMED_BY_PORTAL',
        submittedAt: new Date(),
        portalReference: result.reference,
        portalConfirmationText: result.evidence,
      });
      await status.clearError(ctx.app);
      return 'SUBMISSION_CONFIRMED';
    case 'VALIDATION_ERROR':
      // The form came back with errors: the portal did not accept it, so a
      // corrected resubmission (after a new approval) is safe.
      await status.update(ctx.app, { submissionStatus: 'SUBMISSION_FAILED', submitAttemptedAt: null });
      await status.recordError(ctx.app, 'WEBSITE_VALIDATION_FAILED', result.errors.slice(0, 3).join(' | '));
      await rescanFields(page(ctx), ctx.app._id, 'APPLICATION');
      return pauseForManualInput(ctx, await readinessProblems(ctx.app._id, 'APPLICATION'), `The portal reported: ${result.errors.slice(0, 5).join(' | ')}`);
    case 'DUPLICATE':
      await status.update(ctx.app, { submissionStatus: 'SUBMISSION_FAILED' });
      return stop(ctx, 'APPLICATION_BLOCKED', 'DUPLICATE_APPLICATION_WARNING');
    case 'CHALLENGE':
      return pauseForChallenge(ctx, result.challenge, 'SUBMITTING_APPLICATION', { stillThere: await justCompleted(ctx, 'COMPLETE_CHALLENGE') });
    default:
      return finishUnknown(ctx, 'UNKNOWN_SUBMISSION_RESULT');
  }
}

async function afterConfirmed(ctx) {
  const gmail = await gmailConnected(ctx.app.user);
  await notify(ctx.app.user, {
    applicationId: ctx.app._id,
    type: 'APPLICATION_SUBMITTED',
    title: `${ctx.app.companyName}: application submitted`,
    message: `The portal confirmed your application for ${ctx.app.jobTitle}${ctx.app.portalReference ? ` (reference ${ctx.app.portalReference})` : ''}.`,
  });
  if (ctx.app.jobOpportunity) await JobOpportunity.updateOne({ _id: ctx.app.jobOpportunity }, { $set: { status: 'APPLIED' } });
  if (!ctx.user.settings?.keepBrowserOpenAfterSubmit) await sessionManager.close(ctx.app._id, 'SUBMITTED');
  if (gmail) {
    await status.update(ctx.app, { emailStatus: 'AWAITING_CONFIRMATION_EMAIL', emailTrackingStartedAt: new Date() });
    return 'AWAITING_CONFIRMATION_EMAIL';
  }
  await status.update(ctx.app, { emailStatus: 'NOT_CONNECTED' });
  return STOP;
}

const HANDLERS = {
  APPLICATION_CREATED: async () => 'OPENING_COMPANY_PORTAL',
  OPENING_COMPANY_PORTAL: openPortal,
  CHECKING_ACCOUNT_STATUS: checkAccountStatus,
  ACCOUNT_LOGIN_REQUIRED: loginRequired,
  ACCOUNT_CREATION_REQUIRED: creationRequired,
  FILLING_ACCOUNT_DETAILS: fillAccountDetails,
  ACCOUNT_SUBMISSION_PENDING: submitAccount,
  ACCOUNT_CREATED: accountCreated,
  ACCOUNT_VERIFIED: accountVerified,
  OPENING_JOB_APPLICATION: openJobApplication,
  DETECTING_FORM_FIELDS: detectFormFields,
  MAPPING_PROFILE_DATA: mapProfileData,
  FILLING_APPLICATION: fillApplication,
  VALIDATING_APPLICATION: validateApplication,
  SUBMISSION_PENDING: finalCheckBeforeSubmit,
  SUBMITTING_APPLICATION: submitApplication,
  SUBMISSION_CONFIRMED: afterConfirmed,
};

// Stages that need a live page; if the session is gone we restart from the portal.
const NEEDS_SESSION = new Set(Object.keys(HANDLERS).filter((s) => !['APPLICATION_CREATED', 'OPENING_COMPANY_PORTAL', 'SUBMISSION_CONFIRMED', 'ACCOUNT_VERIFIED'].includes(s)));

// ------------------------------------------------------------------ runner

async function runLoop(applicationId, trigger) {
  await require('./liveFieldSync').settle(applicationId);
  let app = await Application.findById(applicationId);
  if (!app || app.cancelled || TERMINAL_STAGES.includes(app.stage)) return;
  const ctx = await loadContext(app);
  const run = await AutomationRun.create({ application: app._id, user: app.user, trigger, fromStage: app.stage });
  await Application.updateOne({ _id: app._id }, { $set: { running: true } });
  let stopReason = 'WAITING_FOR_USER';
  let errorCode = null;

  try {
    for (let step = 0; step < MAX_STEPS; step += 1) {
      app = await Application.findById(applicationId);
      ctx.app = app;
      if (app.cancelled) {
        stopReason = 'CANCELLED';
        break;
      }
      const handler = HANDLERS[app.stage];
      if (!handler) {
        stopReason = TERMINAL_STAGES.includes(app.stage) ? 'COMPLETED' : 'WAITING_FOR_USER';
        break;
      }
      if (NEEDS_SESSION.has(app.stage) && !sessionManager.has(app._id)) {
        if (app.submitAttemptedAt || POST_SUBMIT_STAGES.includes(app.stage)) {
          await finishUnknown(ctx, 'SESSION_LOST');
          stopReason = 'FAILED';
          break;
        }
        await status.recordError(app, 'SESSION_LOST');
        ctx.app = await status.setStage(app, 'OPENING_COMPANY_PORTAL', { note: 'Re-opening the portal (browser session was not available)', previousOutcome: 'FAILED' });
        continue;
      }
      const started = Date.now();
      const result = await handler(ctx);
      run.steps.push({ stage: app.stage, startedAt: new Date(started), durationMs: Date.now() - started, result: typeof result === 'string' ? `-> ${result}` : String(result.description) });
      if (result === WAIT) break;
      if (result === STOP) {
        const latest = await Application.findById(applicationId);
        stopReason = ['APPLICATION_FAILED'].includes(latest.stage) ? 'FAILED' : latest.stage === 'APPLICATION_BLOCKED' ? 'BLOCKED' : 'COMPLETED';
        break;
      }
      ctx.app = await status.setStage(app, result);
      if (step === MAX_STEPS - 1) throw new Error('Workflow exceeded the maximum number of steps');
    }
  } catch (err) {
    errorCode = await handleRunError(ctx, err);
    stopReason = 'FAILED';
  } finally {
    const finalApp = await Application.findByIdAndUpdate(applicationId, { $set: { running: false } }, { new: true });
    run.toStage = finalApp?.stage;
    run.stopReason = stopReason;
    run.errorCode = errorCode;
    run.endedAt = new Date();
    await run.save();
    if (finalApp) await status.publish(finalApp);
  }
}

async function handleRunError(ctx, err) {
  const app = await Application.findById(ctx.app._id);
  const browserGone = err.code === 'SESSION_LOST' || /Target (page|closed)|browser has been closed|Browser closed|has been closed/i.test(err.message || '');
  logger.error('Workflow step failed', { applicationId: String(app._id), stage: app.stage, code: err.code, err: err.message });
  if (err.code === 'CONCURRENCY_LIMIT') {
    await status.recordError(app, 'CONCURRENCY_LIMIT');
    await status.setStage(app, 'APPLICATION_CREATED', { previousOutcome: 'FAILED' });
    return 'CONCURRENCY_LIMIT';
  }
  if (err.code === 'URL_NOT_ALLOWED' || err.code === 'INVALID_URL') {
    await status.recordError(app, err.code);
    await status.setStage(app, 'APPLICATION_FAILED', { previousOutcome: 'FAILED' });
    return err.code;
  }
  if (app.submitAttemptedAt && !['SUBMISSION_CONFIRMED_BY_PORTAL', 'CONFIRMATION_EMAIL_RECEIVED'].includes(app.submissionStatus)) {
    // Never resubmit blindly: the result is unknown until there is evidence.
    await finishUnknown({ ...ctx, app }, browserGone ? 'BROWSER_CRASH' : 'UNKNOWN_SUBMISSION_RESULT');
    return 'SUBMISSION_OUTCOME_UNKNOWN';
  }
  const code = browserGone ? 'BROWSER_CRASH' : err.name === 'TimeoutError' ? 'WEBSITE_UNAVAILABLE' : 'INTERNAL_ERROR';
  await status.recordError(app, code);
  await status.setStage(app, 'APPLICATION_FAILED', { previousOutcome: 'FAILED', note: 'You can retry; your decisions are kept.' });
  if (browserGone) await sessionManager.close(app._id, code, 'LOST');
  return code;
}

/**
 * Start or continue the workflow in the background. Returns the promise of
 * the run (tests await it; HTTP handlers do not).
 */
function run(applicationId, trigger = 'RESUME') {
  const key = String(applicationId);
  if (running.has(key)) return running.get(key);
  const p = runLoop(applicationId, trigger)
    .catch((err) => logger.error('Workflow runner crashed', { applicationId: key, err }))
    .finally(() => running.delete(key));
  running.set(key, p);
  return p;
}

function isRunning(applicationId) {
  return running.has(String(applicationId));
}

/**
 * The person filled or changed fields directly on the portal page: re-read the
 * form, so the website shows the same thing — completed fields leave "Fields
 * requiring your attention", answers go into the bot's memory, and fields the
 * answer revealed are added. Not while the bot itself is working.
 * Returns the number of fields that changed.
 */
async function syncFromPage(applicationId) {
  const id = String(applicationId);
  if (running.has(id)) return 0;
  const app = await Application.findById(id);
  if (!app || app.submitAttemptedAt || TERMINAL_STAGES.includes(app.stage)) return 0;
  const phase = app.stage === 'ACCOUNT_REVIEW_REQUIRED' ? 'REGISTRATION' : 'APPLICATION';
  if (!(await ApplicationField.exists({ application: app._id, phase }))) return 0;
  const p = sessionManager.getPage(id);
  if (!p || p.isClosed()) return 0;
  let changed = await rescanFields(p, app._id, phase);
  if (phase === 'APPLICATION') {
    const ctx = await loadContext(app);
    ctx.adapter = resolveAdapter(app.resolvedAdapter || app.adapterKey || 'auto', { host: app.portalHost });
    changed += await handleRevealedFields(ctx);
  }
  await memoryService.learnFromFields(app);
  await status.recomputeCounts(app._id);
  // Keep the open "fields need your attention" step in line with the page.
  const step = await HumanAction.findOne({ application: app._id, status: 'PENDING', type: 'MANUAL_FIELDS' });
  if (step) {
    step.payload = { ...(step.payload || {}), problems: await readinessProblems(app._id, phase) };
    step.markModified('payload');
    await step.save();
  }
  await status.publish(await Application.findById(id));
  return changed;
}

async function waitForIdle(applicationId) {
  const p = running.get(String(applicationId));
  if (p) await p;
}

// A lost/timed-out browser session while waiting: keep progress, tell the user.
sessionManager.onSessionLost(async (applicationId, reason) => {
  try {
    const app = await Application.findById(applicationId);
    if (!app || TERMINAL_STAGES.includes(app.stage)) return;
    await status.recordError(app, reason === 'SESSION_TIMEOUT' ? 'SESSION_TIMEOUT' : 'BROWSER_CRASH');
    await status.publish(await Application.findById(applicationId));
  } catch (err) {
    logger.error('Session-lost handler failed', { err });
  }
});

module.exports = { run, isRunning, waitForIdle, syncFromPage, HANDLERS, pauseForManualInput, performFill, applyMappings, latestApproval };

// Edits made directly on the portal page are synced to the website.
require('./liveFieldSync').start();
