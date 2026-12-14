// Autopilot pieces that need no browser: the bot's memory matching, how the
// mapper uses memory and the autopilot settings, and reading verification
// emails (codes and links).
require('../helpers/env');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { mapField } = require('../../services/browser/fieldMapper');
const indigo = require('../../services/browser/adapters/indigoAdapter');
const { findMatch, labelKey, tokensOf, scopeFor } = require('../../services/memory/learnedAnswerService');
const { extractCode, extractLink, relevance } = require('../../services/email/verificationMailService');
const { pickVisibility, loginEmailFor } = require('../../services/autopilot/autopilotService');
const { PROFILE } = require('../helpers/fixtures');

let n = 0;
const f = (label, controlType = 'text', extra = {}) => ({ fieldId: `f${(n += 1)}`, label, controlType, section: 'Additional Information', sectionBase: 'Additional Information', required: false, options: [], instance: 0, ...extra });
const opts = (...labels) => labels.map((l) => ({ label: l, value: l }));
const mem = (label, value, extra = {}) => ({ _id: `m-${label}`, kind: 'FIELD', label, labelKey: labelKey(label), tokens: tokensOf(label), controlType: 'text', value, skip: false, companyScope: null, profileKey: null, ...extra });
const ctx = (extra = {}) => ({ phase: 'APPLICATION', adapter: indigo, accountEmail: 'asha.verma@example.com', sectionNotes: {}, ...extra });

describe("the bot's memory", () => {
  test('a reworded question matches; a different question does not', () => {
    const memory = [mem('Do you have a valid Indian passport?', 'Yes', { controlType: 'select' })];
    assert.equal(findMatch(memory, f('Do you hold a valid Indian passport?', 'select'))?.value, 'Yes');
    assert.equal(findMatch(memory, f('Passport expiry date')), null);
    assert.equal(findMatch(memory, f('Indian passport?')), null, 'one shared word is not enough');
    assert.equal(findMatch(memory, f('Current city')), null);
  });

  test('an answer naming the company is used only for that company', () => {
    assert.equal(scopeFor('Why do you want to join IndiGo?', 'IndiGo'), 'indigo');
    assert.equal(scopeFor('Why do you want to join us?', 'IndiGo'), null);
    const memory = [mem('Why do you want to join IndiGo?', 'Travel', { companyScope: 'indigo' })];
    assert.equal(findMatch(memory, f('Why do you want to join IndiGo?'), { companyName: 'IndiGo' })?.value, 'Travel');
    assert.equal(findMatch(memory, f('Why do you want to join IndiGo?'), { companyName: 'Air India' }), null);
  });

  test('a text answer never fills a file upload', () => {
    assert.equal(findMatch([mem('Supporting document', 'abc')], f('Supporting document', 'file')), null);
  });
});

describe('mapper with memory and autopilot', () => {
  test('a new question is asked once (even optional), then answered from memory', () => {
    const q = f('Preferred shift timing', 'select', { options: opts('Morning', 'Evening', 'Night') });
    const first = mapField(q, PROFILE, ctx({ memory: [] }));
    assert.equal(first.status, 'NEEDS_USER_INPUT');
    assert.equal(first.learnable, true);
    const later = mapField(q, PROFILE, ctx({ memory: [mem('Preferred shift timing', 'Evening', { controlType: 'select' })] }));
    assert.equal(later.plan, 'FILL');
    assert.equal(later.fromMemory, true);
    assert.deepEqual(later.fill, { kind: 'option', option: { label: 'Evening', value: 'Evening' } });
  });

  test('a remembered answer that is not among the options is not forced in', () => {
    const q = f('Preferred shift timing', 'select', { options: opts('Day', 'Night') });
    const r = mapField(q, PROFILE, ctx({ memory: [mem('Preferred shift timing', 'Evening', { controlType: 'select' })] }));
    assert.equal(r.status, 'NEEDS_USER_INPUT');
  });

  test('"leave it blank" is remembered for optional fields only', () => {
    const memory = [mem('Favourite travel destination', null, { skip: true })];
    assert.equal(mapField(f('Favourite travel destination'), PROFILE, ctx({ memory })).status, 'OPTIONAL_NOT_FILLED');
    assert.equal(mapField(f('Favourite travel destination', 'text', { required: true }), PROFILE, ctx({ memory })).status, 'NEEDS_USER_INPUT');
  });

  test('a profile gap is filled from memory, optional fields included', () => {
    const profile = { ...PROFILE, contact: { ...PROFILE.contact, alternatePhone: null } };
    const q = f('Alternate Contact Number', 'text', { section: 'Contact Information', sectionBase: 'Contact Information' });
    const r = mapField(q, profile, ctx({ memory: [mem('Alternate mobile number', '9000000001', { profileKey: 'alternatePhone' })] }));
    assert.equal(r.plan, 'FILL');
    assert.equal(r.proposedValue, '9000000001');
  });

  test('sensitive details: confirmed in careful mode, filled directly by default', () => {
    const dob = f('Date Of Birth', 'text', { section: 'Personal Information', sectionBase: 'Personal Information', required: true });
    assert.equal(mapField(dob, PROFILE, ctx({ autopilot: { fillSensitive: false } })).status, 'NEEDS_USER_CONFIRMATION');
    const auto = mapField(dob, PROFILE, ctx({ autopilot: { fillSensitive: true } }));
    assert.equal(auto.plan, 'FILL');
    assert.equal(auto.proposedValue, '14/03/1992');
  });

  test('declarations and terms: signed only with the standing authorisation', () => {
    const sig = f('Typed Signature', 'checkbox', { section: 'Declaration', sectionBase: 'Declaration', required: true });
    assert.equal(mapField(sig, PROFILE, ctx({ autopilot: { fillSensitive: true, authorizeSubmission: false } })).status, 'NEEDS_USER_CONFIRMATION');
    const signed = mapField(sig, PROFILE, ctx({ autopilot: { fillSensitive: true, authorizeSubmission: true } }));
    assert.equal(signed.plan, 'FILL');
    assert.deepEqual(signed.fill, { kind: 'check', checked: true });
  });
});

describe('verification emails', () => {
  test('codes are found next to their keyword; years and other numbers are not codes', () => {
    assert.equal(extractCode('Your passcode is 482913'), '482913');
    assert.equal(extractCode('482913 is your verification code'), '482913');
    assert.equal(extractCode('OTP: 7720. Valid for 10 minutes.'), '7720');
    assert.equal(extractCode('Thanks for registering in 2026. Welcome aboard!'), null);
  });

  test('the verification link is chosen over privacy / social links', () => {
    const text = 'Welcome! Verify: https://career5.successfactors.eu/careers?verifyToken=abc. Privacy https://www.sap.com/privacy https://www.linkedin.com/company/x';
    assert.equal(extractLink(text, 'career5.successfactors.eu'), 'https://career5.successfactors.eu/careers?verifyToken=abc');
    assert.equal(extractLink('Follow us https://www.linkedin.com/company/x', 'a.com'), null);
  });

  test("the company's own mail ranks above an unrelated code", () => {
    const app = { companyName: 'IndiGo', portalHost: 'career5.successfactors.eu' };
    const portal = relevance({ from: 'IndiGo Careers <noreply@goindigo.in>', subject: 'Your one-time passcode', snippet: '' }, app, 'CODE');
    const bank = relevance({ from: 'Bank <alerts@bank.example>', subject: 'OTP for transaction', snippet: '' }, app, 'CODE');
    assert.ok(portal > bank);
  });
});

describe('autopilot settings helpers', () => {
  test('the most private visibility is chosen unless the user set one', () => {
    const options = ['All recruiters', 'Only recruiters managing jobs I apply to'];
    assert.equal(pickVisibility(options), 'Only recruiters managing jobs I apply to');
    assert.equal(pickVisibility(options, 'all recruiters'), 'All recruiters');
    assert.equal(pickVisibility([]), null);
  });

  test('portal email: Settings first, then the profile, then the login email', () => {
    assert.equal(loginEmailFor({ autopilot: { portalEmail: 'jobs@x.com' }, email: 'a@x.com' }, { contact: { email: 'p@x.com' } }), 'jobs@x.com');
    assert.equal(loginEmailFor({ autopilot: {}, email: 'a@x.com' }, { contact: { email: 'p@x.com' } }), 'p@x.com');
    assert.equal(loginEmailFor({ email: 'a@x.com' }, {}), 'a@x.com');
  });
});
