// End-to-end: account edge cases against the mock portal.
//  - a registration attempt for an email that already has an account is
//    detected, never retried, and the workflow switches to sign-in
//  - a lost browser session is recovered with Retry, keeping the user's answers
//  - opted-in saved credentials are stored encrypted and used to sign in
//  - "You have already applied" pauses for the user instead of continuing
require('../helpers/env');
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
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
const vault = require('../../services/security/credentialVault');
const { Application, ApplicationField, HumanAction, CompanyAccount } = require('../../models');

let portal;

async function settle(appId) {
  await workflow.waitForIdle(appId);
  return Application.findById(appId);
}
async function pending(appId, type) {
  const a = await HumanAction.findOne({ application: appId, status: 'PENDING', type });
  assert.ok(a, `expected pending ${type}`);
  return a;
}
async function newUser(email) {
  const { user } = await authService.register({ name: 'Test Person', email, password: 'SuperSecret123' });
  await profileService.updateProfile(user._id, { ...PROFILE, contact: { ...PROFILE.contact } });
  await documentService.storeDocument(user._id, uploadFile('resume.pdf', samplePdf()), { category: 'RESUME', makeDefault: true });
  return user;
}
async function newApp(user) {
  const app = await history.create(user._id, { companyName: 'IndiGo', jobTitle: 'Senior Software Engineer - Digital', applicationUrl: `${portal.url}/careers/job/R-1042` });
  await actions.start(user._id, app._id);
  await settle(app._id);
  return app._id;
}
// The user signs in themselves in the live browser.
async function userSignsIn(appId, email, password) {
  const page = sessionManager.getPage(appId);
  await page.fill('#username', email);
  await page.fill('#password', password);
  await page.click('button[type="submit"]');
  await page.waitForLoadState('domcontentloaded');
}
const APPROVAL = { decision: 'APPROVE', password: 'GoodPass#2026', profileVisibility: 'Only recruiters managing jobs I apply to', acceptTerms: true };

describe('account paths', () => {
  before(async () => {
    await useTestDb('e2e_accounts');
    portal = await mockPortal.start(0);
  });
  after(async () => {
    await sessionManager.closeAll();
    await browserManager.shutdown();
    portal.server.close();
    await closeTestDb();
  });

  let userA;
  let appA;

  test('registering an email that already has an account switches to sign-in and never registers twice', async () => {
    userA = await newUser('existing.user@example.com');
    portal.state.users.set('existing.user@example.com', { email: 'existing.user@example.com', password: 'Portal#Pass1', firstName: 'Test', lastName: 'Person', residence: 'India', phone: '9000000002' });
    appA = await newApp(userA);
    await actions.respond(userA._id, (await pending(appA, 'RESOLVE_ACCOUNT_STATUS'))._id, { decision: 'CREATE_ACCOUNT' });
    await settle(appA);
    await actions.respond(userA._id, (await pending(appA, 'APPROVE_REGISTRATION'))._id, APPROVAL);
    const a = await settle(appA);
    assert.equal(a.stage, 'ACCOUNT_LOGIN_REQUIRED');
    assert.equal(a.lastError.code, 'ACCOUNT_ALREADY_EXISTS');
    assert.equal(a.accountStatus, 'ACCOUNT_EXISTS');
    assert.equal((await CompanyAccount.findOne({ user: userA._id })).status, 'EXISTS');
    const signIn = await pending(appA, 'SIGN_IN');
    assert.equal(signIn.requiresLiveBrowser, true);
    assert.equal(portal.state.pending.size, 0, 'no second registration');

    // "Done" before signing in: still not signed in, asked again.
    await actions.respond(userA._id, signIn._id, { decision: 'DONE' });
    await settle(appA);
    const again = await pending(appA, 'SIGN_IN');
    assert.match(again.failureMessage, /not appear to be signed in/);

    await userSignsIn(appA, 'existing.user@example.com', 'Portal#Pass1');
    await actions.respond(userA._id, again._id, { decision: 'DONE' });
    const b = await settle(appA);
    assert.equal(b.stage, 'MANUAL_INPUT_REQUIRED', b.lastError?.message);
    assert.equal(b.accountVerified, true);
  });

  test('a lost browser session is recovered with Retry and keeps the user\'s answers', async () => {
    const why = await ApplicationField.findOne({ application: appA, label: 'Why do you want to join IndiGo?' });
    await actions.setFieldValue(userA._id, appA, why._id, 'Because I love aviation.');
    await actions.setRelatives(userA._id, appA, { hasRelative: false });

    await sessionManager.close(appA, 'TEST_CRASH', 'LOST'); // simulate a crash
    await assert.rejects(actions.recheck(userA._id, appA), (e) => e.code === 'SESSION_LOST');

    await actions.retry(userA._id, appA);
    let a = await settle(appA);
    assert.equal(a.stage, 'ACCOUNT_LOGIN_REQUIRED', 'new browser session needs a sign-in again');
    await userSignsIn(appA, 'existing.user@example.com', 'Portal#Pass1');
    await actions.respond(userA._id, (await pending(appA, 'SIGN_IN'))._id, { decision: 'DONE' });
    a = await settle(appA);
    assert.equal(a.stage, 'MANUAL_INPUT_REQUIRED');

    const page = sessionManager.getPage(appA);
    assert.equal(await page.inputValue('#whyJoin'), 'Because I love aviation.', 'typed answer re-applied');
    assert.equal(await page.inputValue('#relHas'), 'NA', 'relatives answer re-applied');
    assert.equal((await ApplicationField.findOne({ application: appA, label: 'Why do you want to join IndiGo?' })).status, 'FILLED');
  });

  test('opt-in saved credentials are stored encrypted and used to sign in automatically', async () => {
    const user = await newUser('saver@example.com');
    const appId = await newApp(user);
    await actions.respond(user._id, (await pending(appId, 'RESOLVE_ACCOUNT_STATUS'))._id, { decision: 'CREATE_ACCOUNT' });
    await settle(appId);
    await actions.respond(user._id, (await pending(appId, 'APPROVE_REGISTRATION'))._id, { ...APPROVAL, saveCredentials: true });
    await settle(appId);
    const code = portal.state.inbox.find((m) => m.to === 'saver@example.com').passcode;
    await actions.respond(user._id, (await pending(appId, 'OTP'))._id, { decision: 'DONE', otp: code });
    let a = await settle(appId);
    assert.equal(a.stage, 'MANUAL_INPUT_REQUIRED');

    const account = await CompanyAccount.findOne({ user: user._id }).select('+encryptedPassword');
    assert.equal(account.credentialSaved, true);
    assert.equal(JSON.stringify(account.encryptedPassword).includes('GoodPass'), false, 'not stored in plain text');
    assert.equal(vault.decrypt(account.encryptedPassword, `${user._id}:${account.portalHost}`), 'GoodPass#2026');
    assert.equal(JSON.stringify(account.toJSON()).includes('encryptedPassword'), false, 'never serialised to clients');

    await sessionManager.close(appId, 'TEST_CRASH', 'LOST');
    await actions.retry(user._id, appId);
    a = await settle(appId);
    assert.equal(a.stage, 'MANUAL_INPUT_REQUIRED', 'signed in with the saved credentials, no sign-in step');
    assert.equal(await HumanAction.countDocuments({ application: appId, type: 'SIGN_IN' }), 0);
  });

  test('"already applied" on the portal pauses for the user, who can stop', async () => {
    const user = await newUser('applied.before@example.com');
    portal.state.users.set('applied.before@example.com', { email: 'applied.before@example.com', password: 'Portal#Pass1', firstName: 'A', lastName: 'B' });
    portal.state.applications.push({ reference: 'IGA-1', email: 'applied.before@example.com', jobId: 'R-1042', jobTitle: 'x', fields: {}, files: {} });
    const appId = await newApp(user);
    await actions.respond(user._id, (await pending(appId, 'RESOLVE_ACCOUNT_STATUS'))._id, { decision: 'HAVE_ACCOUNT' });
    await settle(appId);
    await userSignsIn(appId, 'applied.before@example.com', 'Portal#Pass1');
    await actions.respond(user._id, (await pending(appId, 'SIGN_IN'))._id, { decision: 'DONE' });
    let a = await settle(appId);
    assert.equal(a.stage, 'HUMAN_ACTION_REQUIRED');
    assert.equal(a.lastError.code, 'DUPLICATE_APPLICATION_WARNING');
    const warn = await pending(appId, 'DUPLICATE_APPLICATION_WARNING');
    await actions.respond(user._id, warn._id, { decision: 'STOP' });
    a = await Application.findById(appId);
    assert.equal(a.stage, 'APPLICATION_FAILED');
    assert.equal(a.cancelled, true);
    assert.equal(sessionManager.has(appId), false);
  });

  test('an account provider that refuses automated browsers stops the run with a clear reason', async () => {
    const user = await newUser('sso.person@example.com');
    const app = await history.create(user._id, { companyName: 'Example Co', jobTitle: 'Engineer', applicationUrl: `${portal.url}/sso/rejected` });
    await actions.start(user._id, app._id);
    const a = await settle(app._id);
    assert.equal(a.stage, 'APPLICATION_BLOCKED');
    assert.equal(a.lastError.code, 'AUTOMATED_SIGN_IN_BLOCKED');
    assert.match(a.lastError.message, /does not work around that security check/);
    assert.equal(await HumanAction.countDocuments({ application: app._id, status: 'PENDING' }), 0, 'nothing left waiting for the user');
  });

  test("SuccessFactors' expired page: the job is opened again once, then the step goes to the user", async () => {
    await sessionManager.closeAll(); // earlier tests leave their (paused) browsers open
    const user = await newUser('sf.person@example.com');
    const app = await history.create(user._id, { companyName: 'IndiGo', jobTitle: 'Engineer', applicationUrl: `${portal.url}/sf/expired` });
    await actions.start(user._id, app._id);
    const a = await settle(app._id);
    assert.equal(a.stage, 'HUMAN_ACTION_REQUIRED', `${a.lastError?.code}: ${a.lastError?.message}`);
    assert.equal(a.lastError.code, 'PORTAL_SESSION_EXPIRED');
    const step = await HumanAction.findOne({ application: app._id, status: 'PENDING' }).lean();
    assert.equal(step.type, 'NAVIGATE_TO_FORM');
    assert.equal(step.title, 'Open the job again');
    assert.ok(a.autopilotLog.some((l) => /opening the job again/.test(l.message)), 'it retried once first');
  });
});
