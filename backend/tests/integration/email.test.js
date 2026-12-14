// Gmail confirmation tracking with the Gmail API replaced by a fake.
require('../helpers/env');
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { useTestDb, closeTestDb } = require('../helpers/db');
const vault = require('../../services/security/credentialVault');
const gmailOAuth = require('../../services/email/gmailOAuthService');
const gmailClient = require('../../services/email/gmailClient');
const { checkApplication } = require('../../services/email/confirmationEmailService');
const { User, Application, EmailConnection } = require('../../models');

let inbox = [];
function fakeFetch(url) {
  const u = String(url);
  const json = (body, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => body });
  if (u.includes('oauth2.googleapis.com/token')) return json({ access_token: 'fake-access' });
  if (u.includes('/messages?')) return json({ messages: inbox.map((m) => ({ id: m.id })) });
  const m = u.match(/\/messages\/([^?]+)\?/);
  if (m) {
    const msg = inbox.find((x) => x.id === m[1]);
    return json({ id: msg.id, internalDate: String(new Date(msg.date).getTime()), snippet: msg.snippet, payload: { headers: [{ name: 'From', value: msg.from }, { name: 'Subject', value: msg.subject }] } });
  }
  return json({}, 404);
}

describe('confirmation email tracking', () => {
  let user;
  const mkApp = (over = {}) =>
    Application.create({
      user: user._id,
      companyName: 'IndiGo',
      jobTitle: 'Senior Software Engineer - Digital',
      applicationUrl: 'https://careers.goindigo.in/job/1',
      portalHost: 'careers.goindigo.in',
      stage: 'AWAITING_CONFIRMATION_EMAIL',
      submissionStatus: 'SUBMISSION_CONFIRMED_BY_PORTAL',
      emailStatus: 'AWAITING_CONFIRMATION_EMAIL',
      submitAttemptedAt: new Date('2026-12-10T10:00:00Z'),
      submittedAt: new Date('2026-12-10T10:00:10Z'),
      emailTrackingStartedAt: new Date(),
      portalReference: 'IGA-1042',
      ...over,
    });

  before(async () => {
    await useTestDb('email');
    gmailOAuth.setFetch(fakeFetch);
    gmailClient.setFetch(fakeFetch);
    user = await User.create({ name: 'Asha', email: 'asha@example.com', passwordHash: 'x' });
    await EmailConnection.create({ user: user._id, emailAddress: 'asha@example.com', scopes: ['https://www.googleapis.com/auth/gmail.readonly'], status: 'ACTIVE', encryptedRefreshToken: vault.encrypt('refresh-token', String(user._id)) });
  });
  after(closeTestDb);

  test('a passcode email and an account email are not taken as the confirmation', async () => {
    inbox = [
      { id: 'm1', from: 'IndiGo Careers <noreply@goindigo.in>', subject: 'Your one-time passcode', snippet: 'Your passcode is 123456', date: '2026-12-10T10:01:00Z' },
      { id: 'm2', from: 'IndiGo Careers <noreply@goindigo.in>', subject: 'Welcome! Your account is registered', snippet: 'You have registered', date: '2026-12-10T10:02:00Z' },
    ];
    const app = await mkApp();
    assert.equal(await checkApplication(app), null);
    assert.equal((await Application.findById(app._id)).emailStatus, 'AWAITING_CONFIRMATION_EMAIL');
  });

  test('the real confirmation is matched and the dashboard state updated', async () => {
    inbox.push({ id: 'm3', from: 'IndiGo Careers <noreply@goindigo.in>', subject: 'Thank you for applying - Senior Software Engineer - Digital', snippet: 'We have received your application IGA-1042', date: '2026-12-10T10:06:00Z' });
    const app = await Application.findOne({ user: user._id });
    const r = await checkApplication(app);
    assert.ok(r && r.score >= 0.6);
    const fresh = await Application.findById(app._id);
    assert.equal(fresh.emailStatus, 'CONFIRMATION_EMAIL_RECEIVED');
    assert.equal(fresh.submissionStatus, 'CONFIRMATION_EMAIL_RECEIVED');
    assert.equal(fresh.stage, 'CONFIRMATION_RECEIVED');
    assert.equal(fresh.confirmationEmail.messageId, 'm3');
  });

  test('two applications to the same company + a vague email = uncertain, not guessed', async () => {
    await Application.deleteMany({});
    inbox = [{ id: 'm9', from: 'IndiGo Careers <noreply@goindigo.in>', subject: 'Thank you for applying', snippet: 'We have received your application', date: '2026-12-10T10:06:00Z' }];
    const a1 = await mkApp({ portalReference: null });
    await mkApp({ jobTitle: 'Data Analyst - Revenue Management', portalReference: null });
    const r = await checkApplication(a1);
    assert.equal(r.uncertain, true);
    assert.equal((await Application.findById(a1._id)).emailStatus, 'STATUS_UNCERTAIN');
  });
});
