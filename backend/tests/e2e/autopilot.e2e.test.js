// End-to-end: autopilot. The user saved a portal email + password, connected
// Gmail (faked here: it reads the mock portal's outbox) and authorised the
// bot to accept terms and submit.
//
//  1st application: the only things left for the user are the "verify you are
//     human" check and the questions the bot has never seen. Sign-in attempt,
//     account creation, the emailed passcode, sensitive details, the typed
//     signature and the submission all happen on their own.
//  2nd application: the bot remembers those answers and signs in by itself:
//     zero human steps.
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
const autopilot = require('../../services/autopilot/autopilotService');
const sessionManager = require('../../services/browser/sessionManager');
const browserManager = require('../../services/browser/browserManager');
const gmailOAuth = require('../../services/email/gmailOAuthService');
const gmailClient = require('../../services/email/gmailClient');
const vault = require('../../services/security/credentialVault');
const { Application, ApplicationField, HumanAction, CompanyAccount, EmailConnection, LearnedAnswer } = require('../../models');

const PORTAL_EMAIL = 'asha.jobs@example.com';
const PORTAL_PASSWORD = 'Sky-Pilot2026';
let portal;
let gmailReads = 0;

// Gmail API fake backed by the mock portal's outbox (only mail sent to the portal email).
async function fakeGmail(url) {
  const u = String(url);
  const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
  if (u.includes('oauth2.googleapis.com/token')) return json({ access_token: 'fake-access' });
  const state = await (await fetch(`${portal.url}/__test/state`)).json();
  const mails = state.inbox.map((m, i) => ({ ...m, id: `mp-${i}` })).filter((m) => m.to === PORTAL_EMAIL);
  if (u.includes('/messages?')) {
    gmailReads += 1;
    const after = Number((decodeURIComponent(u).match(/after:(\d+)/) || [])[1] || 0);
    return json({ messages: mails.filter((m) => new Date(m.at).getTime() / 1000 >= after).reverse().map((m) => ({ id: m.id })) });
  }
  const id = (u.match(/\/messages\/([^?]+)\?/) || [])[1];
  const m = mails.find((x) => x.id === decodeURIComponent(id || ''));
  if (!m) return json({}, 404);
  const headers = [
    { name: 'From', value: 'IndiGo Careers <careers-noreply@goindigo.example>' },
    { name: 'Subject', value: m.subject },
  ];
  return json({
    id: m.id,
    internalDate: String(new Date(m.at).getTime()),
    snippet: m.body.slice(0, 100),
    payload: { mimeType: 'text/plain', headers, body: { data: Buffer.from(m.body).toString('base64url') } },
  });
}

async function settle(appId) {
  await workflow.waitForIdle(appId);
  return Application.findById(appId);
}
async function pending(appId, type) {
  const a = await HumanAction.findOne({ application: appId, status: 'PENDING', type });
  assert.ok(a, `expected a pending ${type}`);
  return a;
}
const field = (appId, label) => ApplicationField.findOne({ application: appId, phase: 'APPLICATION', label });
// Human steps = actions the user had to handle (autopilot approvals excluded)
const humanSteps = async (appId) => (await HumanAction.find({ application: appId }).lean()).filter((h) => !h.payload?.auto).map((h) => h.type);

describe('autopilot', () => {
  let user;

  before(async () => {
    await useTestDb('e2e_autopilot');
    portal = await mockPortal.start(0);
    gmailOAuth.setFetch(fakeGmail);
    gmailClient.setFetch(fakeGmail);
    ({ user } = await authService.register({ name: 'Asha Verma', email: 'asha.verma@example.com', password: 'SuperSecret123' }));
    await profileService.updateProfile(user._id, PROFILE);
    await documentService.storeDocument(user._id, uploadFile('asha-resume.pdf', samplePdf()), { category: 'RESUME', label: 'Main resume', makeDefault: true });
    await EmailConnection.create({ user: user._id, emailAddress: PORTAL_EMAIL, scopes: ['https://www.googleapis.com/auth/gmail.readonly'], status: 'ACTIVE', encryptedRefreshToken: vault.encrypt('refresh-token', String(user._id)) });
  });

  after(async () => {
    await sessionManager.closeAll();
    await browserManager.shutdown();
    portal.server.close();
    await closeTestDb();
  });

  test('settings: the portal password is stored encrypted and never returned', async () => {
    const s = await autopilot.updateSettings(user._id, { portalEmail: PORTAL_EMAIL, portalPassword: PORTAL_PASSWORD, authorizeSubmission: true });
    assert.equal(s.handsFree, true);
    assert.equal(s.fillSensitive, true, 'sensitive details are filled without asking by default');
    assert.equal(s.portalPasswordSaved, true);
    assert.equal(JSON.stringify(s).includes(PORTAL_PASSWORD), false);
    const raw = await require('../../models').User.findById(user._id).select('+portalPasswordEncrypted').lean();
    assert.equal(JSON.stringify(raw).includes(PORTAL_PASSWORD), false, 'not stored in plain text');
  });

  let first;
  test('1st application: only the human check and the new questions need the user', async () => {
    const app = await history.create(user._id, { companyName: 'IndiGo', jobTitle: 'Senior Software Engineer - Digital', applicationUrl: `${portal.url}/careers/job/R-1042?challenge=1` });
    first = app._id;
    await actions.start(user._id, first);
    let a = await settle(first);
    assert.equal(a.stage, 'CAPTCHA_REQUIRED', 'human verification is never automated');

    // The user solves it in the live browser.
    const page = sessionManager.getPage(first);
    await page.check('input[name="human"]');
    await page.click('button[type="submit"]');
    await page.getByText('Apply now').waitFor();
    await actions.respond(user._id, (await pending(first, 'COMPLETE_CHALLENGE'))._id, { decision: 'DONE' });
    a = await settle(first);

    // Sign-in with the portal email failed (no account yet) -> account created
    // -> passcode read from Gmail and entered -> form filled.
    assert.equal(a.stage, 'MANUAL_INPUT_REQUIRED', a.lastError?.message);
    assert.equal(a.autoLoginTried, true);
    assert.equal(a.autoCreateTried, true);
    const state = await (await fetch(`${portal.url}/__test/state`)).json();
    const portalUser = state.users.find((u) => u.email === PORTAL_EMAIL);
    assert.ok(portalUser, 'account created with the portal email');
    const regApproval = await HumanAction.findOne({ application: first, type: 'APPROVE_REGISTRATION', 'payload.auto': true }).lean();
    assert.equal(regApproval.payload.generatedPassword, false, 'the portal password from Settings was accepted');
    assert.equal(portalUser.visibility, 'APPLIED', 'most private visibility chosen');
    assert.equal(portalUser.jobAlerts, false);
    assert.equal(portalUser.careerUpdates, false);
    assert.ok(gmailReads > 0, 'Gmail was read for the passcode');
    assert.ok(a.autopilotLog.some((l) => /code from your Gmail/.test(l.message)));
    assert.equal(a.autopilotLog.some((l) => /\d{6}/.test(l.message)), false, 'the code is never logged');
    const account = await CompanyAccount.findOne({ user: user._id, loginEmail: PORTAL_EMAIL }).select('+encryptedPassword');
    assert.equal(account.status, 'ACTIVE');
    assert.equal(account.credentialSaved, true);

    // Sensitive details and the declaration were completed without asking.
    assert.equal((await field(first, 'Date Of Birth')).status, 'FILLED');
    assert.equal((await field(first, 'Gender')).status, 'FILLED');
    assert.equal((await field(first, 'Typed Signature')).status, 'FILLED');
    assert.equal(await page.isChecked('#typedSignature'), true);

    // What is left: questions the bot has never seen (required AND optional).
    const manual = await pending(first, 'MANUAL_FIELDS');
    const labels = manual.payload.problems.map((p) => p.label);
    assert.ok(labels.includes('Why do you want to join IndiGo?'));
    assert.ok(labels.includes('Do you hold a valid Indian passport?'), 'optional new question asked once');
    assert.equal(labels.some((l) => /date of birth|gender|signature/i.test(l)), false, labels.join(', '));

    await actions.setFieldValue(user._id, first, (await field(first, 'Why do you want to join IndiGo?'))._id, 'To build reliable systems for millions of travellers.');
    await actions.setFieldValue(user._id, first, (await field(first, 'Do you hold a valid Indian passport?'))._id, 'Yes');
    await actions.setRelatives(user._id, first, { hasRelative: false });
    await actions.respond(user._id, manual._id, { decision: 'CONTINUE' });
    a = await settle(first);

    // "Yes" revealed a follow-up question: also new, also asked once.
    assert.equal(a.stage, 'MANUAL_INPUT_REQUIRED', a.lastError?.message);
    const followUp = await pending(first, 'MANUAL_FIELDS');
    assert.deepEqual(followUp.payload.problems.map((p) => p.label), ['Passport expiry date']);
    await actions.setFieldValue(user._id, first, (await field(first, 'Passport expiry date'))._id, '31/12/2030');
    await actions.respond(user._id, followUp._id, { decision: 'CONTINUE' });
    a = await settle(first);

    // Submitted under the user's standing authorisation; Gmail is connected,
    // so the dashboard now waits for the confirmation email.
    assert.equal(a.submissionStatus, 'SUBMISSION_CONFIRMED_BY_PORTAL', `${a.stage}: ${a.lastError?.message || ''}`);
    assert.equal(a.stage, 'AWAITING_CONFIRMATION_EMAIL');
    const sent = (await (await fetch(`${portal.url}/__test/state`)).json()).applications;
    assert.equal(sent.length, 1);
    assert.equal(sent[0].fields.dob, '14/03/1992');
    assert.equal(sent[0].fields.typedSignature, '1');

    // The user handled exactly: the human check, the new questions.
    assert.deepEqual([...new Set(await humanSteps(first))].sort(), ['COMPLETE_CHALLENGE', 'MANUAL_FIELDS']);
    const autoApprovals = await HumanAction.find({ application: first, 'payload.auto': true }).lean();
    assert.deepEqual(autoApprovals.map((h) => h.type).sort(), ['APPROVE_REGISTRATION', 'APPROVE_SUBMISSION'], 'delegated approvals are recorded for audit');
    assert.equal(JSON.stringify(autoApprovals).includes(PORTAL_PASSWORD), false);

    const memory = await LearnedAnswer.find({ user: user._id }).lean();
    assert.equal(memory.length, 4, 'why-join, passport, passport expiry, relatives');
  });

  test('2nd application: the bot signs in and reuses the remembered answers — zero human steps', async () => {
    const app = await history.create(user._id, { companyName: 'IndiGo', jobTitle: 'Data Analyst - Revenue Management', applicationUrl: `${portal.url}/careers/job/R-1077` });
    await actions.start(user._id, app._id);
    const a = await settle(app._id);
    const asked = (await HumanAction.find({ application: app._id, status: 'PENDING' }).lean()).map((h) => [h.type, (h.payload?.problems || []).map((p) => `${p.label}: ${p.problem}`)]);
    assert.equal(a.submissionStatus, 'SUBMISSION_CONFIRMED_BY_PORTAL', `${a.stage}: ${a.lastError?.message || ''} ${JSON.stringify(asked)}`);
    assert.deepEqual(await humanSteps(app._id), []);
    assert.equal(a.autoCreateTried, false, 'signed in, no second account');

    const why = await field(app._id, 'Why do you want to join IndiGo?');
    assert.equal(why.filledFromMemory, true);
    assert.equal(why.reason, 'Filled from your earlier answer');
    assert.equal((await field(app._id, 'Do you hold a valid Indian passport?')).value, 'Yes');
    assert.equal((await field(app._id, 'Passport expiry date')).value, '31/12/2030');
    const sent = (await (await fetch(`${portal.url}/__test/state`)).json()).applications;
    assert.equal(sent.length, 2);
    assert.equal(sent[1].jobId, 'R-1077');
    assert.equal(sent[1].fields.whyJoin, 'To build reliable systems for millions of travellers.');
    assert.equal(sent[1].fields.relHas, 'NA');
    const used = await LearnedAnswer.findOne({ user: user._id, kind: 'FIELD', label: /why/i }).lean();
    assert.equal(used.timesUsed, 1);
  });

  test('applying to the same job again: autopilot stops instead of applying twice', async () => {
    const app = await history.create(user._id, { companyName: 'IndiGo', jobTitle: 'Data Analyst - Revenue Management', applicationUrl: `${portal.url}/careers/job/R-1077` });
    await actions.start(user._id, app._id);
    const a = await settle(app._id);
    assert.equal(a.stage, 'APPLICATION_BLOCKED');
    assert.equal(a.lastError.code, 'DUPLICATE_APPLICATION_WARNING');
    assert.equal((await (await fetch(`${portal.url}/__test/state`)).json()).applications.length, 2);
  });
});
