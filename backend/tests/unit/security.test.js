require('../helpers/env');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const vault = require('../../services/security/credentialVault');
const { redact } = require('../../utils/redact');
const { isPrivateIp, parsePortalUrl } = require('../../utils/urlGuard');
const { classifyEmail, scoreEmail } = require('../../services/email/confirmationEmailService');
const { issueTicket, redeemTicket } = require('../../services/events/streamTicketService');

describe('credential vault (AES-256-GCM)', () => {
  test('round trip, bound to its owner', () => {
    const box = vault.encrypt('Portal#Pass1', 'user1:portal');
    assert.equal(JSON.stringify(box).includes('Portal#Pass1'), false);
    assert.equal(vault.decrypt(box, 'user1:portal'), 'Portal#Pass1');
    assert.throws(() => vault.decrypt(box, 'user2:portal'));
  });
  test('tampering is detected', () => {
    const box = vault.encrypt('secret', 'a');
    const data = Buffer.from(box.data, 'base64');
    data[0] ^= 1;
    assert.throws(() => vault.decrypt({ ...box, data: data.toString('base64') }, 'a'));
  });
});

describe('redaction for logs and events', () => {
  test('secret-looking keys are removed at any depth', () => {
    const out = redact({ password: 'x', nested: { otpCode: '1234', refresh_token: 't', ok: 'visible' }, list: [{ newPassword: 'y' }] });
    assert.equal(out.password, '[REDACTED]');
    assert.equal(out.nested.otpCode, '[REDACTED]');
    assert.equal(out.nested.refresh_token, '[REDACTED]');
    assert.equal(out.nested.ok, 'visible');
    assert.equal(out.list[0].newPassword, '[REDACTED]');
  });
  test('tokens inside URLs and bearer headers', () => {
    assert.equal(redact('GET /api/stream?ticket=abc123&x=1'), 'GET /api/stream?ticket=[REDACTED]&x=1');
    assert.equal(redact('Bearer eyJhbGci.x.y'), 'Bearer [REDACTED]');
  });
});

describe('SSRF protection', () => {
  test('private and loopback addresses', () => {
    for (const ip of ['127.0.0.1', '10.0.0.5', '172.16.3.4', '192.168.1.1', '169.254.169.254', '::1', 'fd00::1']) assert.equal(isPrivateIp(ip), true, ip);
    assert.equal(isPrivateIp('8.8.8.8'), false);
  });
  test('only http(s) without embedded credentials', () => {
    assert.throws(() => parsePortalUrl('file:///etc/passwd'));
    assert.throws(() => parsePortalUrl('javascript:alert(1)'));
    assert.throws(() => parsePortalUrl('https://user:pw@example.com/'));
    assert.equal(parsePortalUrl('https://careers.example.com/job/1').hostname, 'careers.example.com');
  });
});

describe('stream tickets', () => {
  test('single use and purpose-bound', () => {
    const { ticket } = issueTicket({ userId: 'u1', purpose: 'sse' });
    assert.equal(redeemTicket(ticket, 'handoff'), null);
    const { ticket: t2 } = issueTicket({ userId: 'u1', purpose: 'sse' });
    assert.equal(redeemTicket(t2, 'sse').userId, 'u1');
    assert.equal(redeemTicket(t2, 'sse'), null);
  });
});

describe('confirmation email matching', () => {
  const app = { companyName: 'IndiGo', jobTitle: 'Senior Software Engineer - Digital', portalHost: 'careers.goindigo.in', submitAttemptedAt: new Date('2026-12-10T10:00:00Z'), portalReference: 'IGA-1042' };
  const email = (subject, snippet = '', from = 'IndiGo Careers <noreply@goindigo.in>', date = '2026-12-10T10:05:00Z') => ({ subject, snippet, from, date: new Date(date) });
  test('account verification and OTP emails are never treated as application confirmations', () => {
    assert.equal(classifyEmail(email('Verify your email address')), 'ACCOUNT_EMAIL');
    assert.equal(scoreEmail(email('Your one-time passcode', 'Your passcode is 123456'), app).score, 0);
  });
  test('"registered" alone is not a confirmation', () => {
    assert.equal(classifyEmail(email('You have registered for job alerts')), 'OTHER');
  });
  test('a real confirmation from the company, after submission, matches', () => {
    const s = scoreEmail(email('Thank you for applying - Senior Software Engineer - Digital', 'We have received your application IGA-1042'), app);
    assert.ok(s.score >= 0.6, JSON.stringify(s));
    assert.ok(s.reasons.includes('Contains the portal reference number'));
  });
  test('an email from before the submission does not match', () => {
    assert.equal(scoreEmail(email('Thank you for applying', '', undefined, '2026-12-01T10:00:00Z'), app).score, 0);
  });
});
