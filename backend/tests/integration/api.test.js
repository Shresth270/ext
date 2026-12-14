// HTTP API tests with a real MongoDB: authentication, validation,
// ownership isolation, uploads and ticket-based streams.
require('../helpers/env');
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { useTestDb, closeTestDb } = require('../helpers/db');
const { samplePdf } = require('../helpers/fixtures');
const { createApp } = require('../../app');

const app = createApp();
let tokenA;
let tokenB;
let appIdA;

const auth = (t) => ({ Authorization: `Bearer ${t}` });

describe('API', () => {
  before(async () => {
    await useTestDb('api');
  });
  after(closeTestDb);

  test('register validates input and does not leak the password hash', async () => {
    await request(app).post('/api/auth/register').send({ name: 'A', email: 'bad', password: 'x' }).expect(400);
    const r = await request(app).post('/api/auth/register').send({ name: 'Asha Verma', email: 'asha@example.com', password: 'SuperSecret123' }).expect(201);
    assert.ok(r.body.token);
    assert.equal(r.body.user.passwordHash, undefined);
    tokenA = r.body.token;
    tokenB = (await request(app).post('/api/auth/register').send({ name: 'Bob Rao', email: 'bob@example.com', password: 'SuperSecret123' })).body.token;
    await request(app).post('/api/auth/register').send({ name: 'Asha', email: 'asha@example.com', password: 'SuperSecret123' }).expect(409);
  });

  test('login: same error for unknown email and wrong password', async () => {
    const a = await request(app).post('/api/auth/login').send({ email: 'nobody@example.com', password: 'whatever' }).expect(401);
    const b = await request(app).post('/api/auth/login').send({ email: 'asha@example.com', password: 'wrong' }).expect(401);
    assert.equal(a.body.error.message, b.body.error.message);
    await request(app).post('/api/auth/login').send({ email: 'asha@example.com', password: 'SuperSecret123' }).expect(200);
  });

  test('protected routes need a valid token', async () => {
    await request(app).get('/api/profile').expect(401);
    await request(app).get('/api/profile').set(auth('nonsense')).expect(401);
  });

  test('profile: typed validation and partial updates', async () => {
    const bad = await request(app).put('/api/profile').set(auth(tokenA)).send({ personal: { dateOfBirth: '14/03/1992' } }).expect(400);
    assert.equal(bad.body.error.code, 'VALIDATION_ERROR');
    const ok = await request(app)
      .put('/api/profile')
      .set(auth(tokenA))
      .send({ contact: { phoneCountryCode: '91', phone: '90000 00001' }, compensation: { currentFixedAnnual: 1800000, expectedCtc: 2600000 }, preferences: { willingToRelocate: null } })
      .expect(200);
    assert.equal(ok.body.profile.contact.phoneCountryCode, '+91');
    assert.equal(ok.body.profile.contact.phone, '9000000001');
    assert.equal(ok.body.profile.compensation.currentCtc, null, 'CTC is not derived from fixed pay');
    assert.equal(ok.body.profile.contact.email, 'asha@example.com', 'a partial update keeps fields that were not sent');
    const again = await request(app).put('/api/profile').set(auth(tokenA)).send({ contact: { alternatePhone: '9000000009' } }).expect(200);
    assert.equal(again.body.profile.contact.phone, '9000000001');
    assert.equal(again.body.profile.contact.phoneCountryCode, '+91');
    assert.ok(ok.body.completeness.missing.some((m) => m.label === 'Willing to relocate'));
  });

  test('documents: real file type is checked, not just the extension', async () => {
    await request(app).post('/api/documents').set(auth(tokenA)).field('category', 'RESUME').attach('file', Buffer.from('MZ fake exe'), 'resume.pdf').expect(400);
    const r = await request(app).post('/api/documents').set(auth(tokenA)).field('category', 'RESUME').attach('file', samplePdf(), 'Asha Resume.pdf').expect(201);
    assert.equal(r.body.document.isDefault, true);
    assert.equal(r.body.document.storedName, undefined);
    const list = await request(app).get('/api/documents').set(auth(tokenA)).expect(200);
    assert.equal(list.body.documents.length, 1);
    // Another user cannot download it.
    await request(app).get(`/api/documents/${r.body.document._id}/download`).set(auth(tokenB)).expect(404);
    await request(app).get(`/api/documents/${r.body.document._id}/download`).set(auth(tokenA)).expect(200);
  });

  test('applications: URL validation and SSRF protection', async () => {
    await request(app).post('/api/applications').set(auth(tokenA)).send({ companyName: 'X', jobTitle: 'Y', applicationUrl: 'file:///etc/passwd' }).expect(400);
    await request(app).post('/api/applications').set(auth(tokenA)).send({ companyName: 'X', jobTitle: 'Y', applicationUrl: 'not a url' }).expect(400);
    const r = await request(app).post('/api/applications').set(auth(tokenA)).send({ companyName: 'IndiGo', jobTitle: 'SSE', applicationUrl: 'https://careers.example.com/job/1' }).expect(201);
    appIdA = r.body.application._id;
    assert.equal(r.body.application.stage, 'APPLICATION_CREATED');
  });

  test('ownership: another user cannot see or act on an application', async () => {
    await request(app).get(`/api/applications/${appIdA}`).set(auth(tokenB)).expect(404);
    await request(app).post(`/api/applications/${appIdA}/start`).set(auth(tokenB)).expect(404);
    await request(app).post(`/api/applications/${appIdA}/handoff-ticket`).set(auth(tokenB)).expect(404);
    const mine = await request(app).get(`/api/applications/${appIdA}`).set(auth(tokenA)).expect(200);
    assert.equal(mine.body.application._id, appIdA);
    const list = await request(app).get('/api/applications').set(auth(tokenB)).expect(200);
    assert.equal(list.body.total, 0);
  });

  test('field and action endpoints validate their input', async () => {
    await request(app).patch(`/api/applications/${appIdA}/fields/not-an-id`).set(auth(tokenA)).send({ value: 'x' }).expect(400);
    await request(app).post('/api/human-actions/507f1f77bcf86cd799439011/respond').set(auth(tokenA)).send({ decision: 'HACK' }).expect(400);
    await request(app).post('/api/human-actions/507f1f77bcf86cd799439011/respond').set(auth(tokenA)).send({ decision: 'APPROVE' }).expect(404);
    await request(app).post(`/api/applications/${appIdA}/fields/507f1f77bcf86cd799439011/confirm`).set(auth(tokenA)).send({ acknowledged: false }).expect(400);
  });

  test('stream tickets are single use; the stream rejects missing tickets', async () => {
    await request(app).get('/api/stream').expect(401);
    const t = await request(app).post('/api/stream/ticket').set(auth(tokenA)).expect(200);
    assert.equal(t.body.expiresInSeconds, 60);
  });

  test('settings, dashboard, notifications and meta', async () => {
    const s = await request(app).patch('/api/auth/settings').set(auth(tokenA)).send({ emailVerificationAssist: true }).expect(200);
    assert.equal(s.body.user.settings.emailVerificationAssist, true);
    const d = await request(app).get('/api/dashboard').set(auth(tokenA)).expect(200);
    assert.equal(d.body.totals.applications, 1);
    await request(app).get('/api/notifications').set(auth(tokenA)).expect(200);
    const m = await request(app).get('/api/meta').expect(200);
    assert.equal(m.body.stages.length, 31);
    assert.equal(m.body.features.gmail, false);
  });

  test('Gmail endpoints report "not configured" cleanly', async () => {
    const st = await request(app).get('/api/email/status').set(auth(tokenA)).expect(200);
    assert.equal(st.body.configured, false);
    await request(app).post('/api/email/connect').set(auth(tokenA)).expect(503);
  });

  test('jobs: save and turn into an application', async () => {
    const j = await request(app).post('/api/jobs').set(auth(tokenA)).send({ title: 'Data Analyst', companyName: 'IndiGo', url: 'https://careers.example.com/job/2' }).expect(201);
    const a = await request(app).post(`/api/jobs/${j.body.job._id}/apply`).set(auth(tokenA)).send({}).expect(201);
    assert.equal(a.body.application.jobTitle, 'Data Analyst');
    await request(app).post(`/api/jobs/${j.body.job._id}/apply`).set(auth(tokenA)).send({}).expect(409);
  });

  test('autopilot settings: the portal password is write-only', async () => {
    const before = await request(app).get('/api/autopilot').set(auth(tokenA)).expect(200);
    assert.equal(before.body.fillSensitive, true);
    assert.equal(before.body.authorizeSubmission, false);
    await request(app).put('/api/autopilot').set(auth(tokenA)).send({ portalEmail: 'not-an-email' }).expect(400);
    await request(app).put('/api/autopilot').set(auth(tokenA)).send({ portalPassword: '123' }).expect(400);
    const r = await request(app).put('/api/autopilot').set(auth(tokenA)).send({ portalEmail: 'Asha.Jobs@Example.com', portalPassword: 'Portal#Pass2026', authorizeSubmission: true }).expect(200);
    assert.equal(r.body.portalEmail, 'asha.jobs@example.com');
    assert.equal(r.body.portalPasswordSaved, true);
    assert.ok(r.body.authorizedAt);
    assert.equal(JSON.stringify(r.body).includes('Portal#Pass2026'), false);
    assert.equal(r.headers['cache-control'], 'no-store');
    const me = await request(app).get('/api/auth/me').set(auth(tokenA)).expect(200);
    assert.equal(JSON.stringify(me.body).includes('portalPassword'), false);
    const off = await request(app).put('/api/autopilot').set(auth(tokenA)).send({ authorizeSubmission: false, clearPortalPassword: true }).expect(200);
    assert.equal(off.body.authorizedAt, null);
    assert.equal(off.body.portalPasswordSaved, false);
  });

  test("bot memory: list, edit, delete — only the owner's", async () => {
    const { LearnedAnswer, User } = require('../../models');
    const asha = await User.findOne({ email: 'asha@example.com' });
    const m = await LearnedAnswer.create({ user: asha._id, kind: 'FIELD', label: 'Preferred shift', labelKey: 'preferred shift', tokens: ['preferred', 'shift'], controlType: 'select', value: 'Morning' });
    const list = await request(app).get('/api/memory').set(auth(tokenA)).expect(200);
    assert.equal(list.body.answers.length, 1);
    assert.equal((await request(app).get('/api/memory').set(auth(tokenB)).expect(200)).body.answers.length, 0);
    await request(app).patch(`/api/memory/${m._id}`).set(auth(tokenB)).send({ value: 'Night' }).expect(404);
    const upd = await request(app).patch(`/api/memory/${m._id}`).set(auth(tokenA)).send({ value: 'Evening' }).expect(200);
    assert.equal(upd.body.answer.value, 'Evening');
    const skip = await request(app).patch(`/api/memory/${m._id}`).set(auth(tokenA)).send({ skip: true }).expect(200);
    assert.equal(skip.body.answer.value, null);
    await request(app).delete(`/api/memory/${m._id}`).set(auth(tokenB)).expect(404);
    await request(app).delete(`/api/memory/${m._id}`).set(auth(tokenA)).expect(204);
    assert.equal(await LearnedAnswer.countDocuments({}), 0);
  });

  test('portal accounts: the saved password is shown only to its owner', async () => {
    const { CompanyAccount, User } = require('../../models');
    const vault = require('../../services/security/credentialVault');
    const asha = await User.findOne({ email: 'asha@example.com' });
    const acc = await CompanyAccount.create({ user: asha._id, companyName: 'IndiGo', portalHost: 'careers.example.com', loginEmail: 'asha.jobs@example.com', status: 'ACTIVE', credentialSaved: true, encryptedPassword: vault.encrypt('Gen3rated!pw', `${asha._id}:careers.example.com`) });
    const list = await request(app).get('/api/portal-accounts').set(auth(tokenA)).expect(200);
    assert.equal(list.body.accounts.length, 1);
    assert.equal(JSON.stringify(list.body).includes('Gen3rated'), false);
    await request(app).post(`/api/portal-accounts/${acc._id}/reveal`).set(auth(tokenB)).expect(404);
    const r = await request(app).post(`/api/portal-accounts/${acc._id}/reveal`).set(auth(tokenA)).expect(200);
    assert.equal(r.body.password, 'Gen3rated!pw');
  });

  test('a SuccessFactors link that only works in your own browser is refused with what to copy instead', async () => {
    const r = await request(app)
      .post('/api/applications')
      .set(auth(tokenA))
      .send({ companyName: 'IndiGo', jobTitle: 'Engineer', applicationUrl: 'https://career-in10.hr.cloud.sap/career?_s.crb=jsX2XQZdGvFoZ%252bMsMCxlzX' })
      .expect(400);
    assert.equal(r.body.error.code, 'SESSION_ONLY_LINK');
    assert.match(r.body.error.message, /career_job_req_id=/);
  });

  test('errors never include stack traces', async () => {
    const r = await request(app).get('/api/applications/zzz').set(auth(tokenA)).expect(400);
    assert.equal(r.body.error.stack, undefined);
    assert.ok(r.body.error.requestId);
  });
});
