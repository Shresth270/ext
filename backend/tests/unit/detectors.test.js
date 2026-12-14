require('../helpers/env');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { detectChallenge } = require('../../services/browser/challengeDetector');
const { classifyPage } = require('../../services/account/accountDetectionService');
const { inspectRegistrationOutcome } = require('../../services/account/accountVerificationService');
const { classifySubmission } = require('../../services/browser/submissionService');
const indigo = require('../../services/browser/adapters/indigoAdapter');

const page = (over = {}) => ({ title: '', text: '', fields: [], buttons: [], errors: [], challenge: {}, passwordCount: 0, frameUrls: [], ...over });
const manyFields = Array.from({ length: 10 }, (_, i) => ({ label: `Field ${i}`, controlType: 'text' }));

describe('challenge detection', () => {
  test('reCAPTCHA image challenge frame is blocking', () => {
    const r = detectChallenge(page({ frameUrls: ['https://www.google.com/recaptcha/api2/bframe?k=x'] }));
    assert.equal(r.blocking, true);
    assert.equal(r.type, 'RECAPTCHA');
  });
  test('Cloudflare interstitial by title', () => assert.equal(detectChallenge(page({ title: 'Just a moment...' })).type, 'BOT_INTERSTITIAL'));
  test('invisible reCAPTCHA v3 badge alone is not a challenge', () => {
    assert.equal(detectChallenge(page({ fields: manyFields, challenge: { recaptchaBadgeOnly: true, recaptchaWidget: true } })).blocking, false);
  });
  test('an unrelated iframe is not a CAPTCHA', () => {
    assert.equal(detectChallenge(page({ fields: manyFields, frameUrls: ['https://www.youtube.com/embed/x'] })).blocking, false);
  });
  test('"I\'m not a robot" mentioned in a long page of text alone is not blocking', () => {
    assert.equal(detectChallenge(page({ fields: manyFields, text: 'FAQ: why do we ask you to tick I\'m not a robot?' })).blocking, false);
  });
  test('checkbox CAPTCHA inside a big form is marked embedded', () => {
    const r = detectChallenge(page({ fields: manyFields, challenge: { recaptchaWidget: true } }));
    assert.equal(r.blocking, true);
    assert.equal(r.embedded, true);
  });
  test('passcode page from the screenshots is an OTP step', () => {
    const r = detectChallenge(page({ text: 'We have sent a one-time password to your email address.', challenge: { otpInput: true } }));
    assert.equal(r.type, 'OTP');
  });
  test('email verification text', () => assert.equal(detectChallenge(page({ text: 'Please verify your email to activate your account.' })).type, 'EMAIL_VERIFICATION'));
});

describe('account detection', () => {
  const btn = (text, extra = {}) => ({ text, isLink: false, inForm: true, ...extra });
  test('registration page', () => {
    const r = classifyPage(page({ passwordCount: 2, fields: [{ label: 'Email Address', controlType: 'email' }, { label: 'Retype Email Address', controlType: 'email' }], buttons: [btn('Create Account')] }), indigo);
    assert.equal(r.state, 'REGISTRATION_FORM');
  });
  test('sign-in page with a create-account link', () => {
    const r = classifyPage(page({ passwordCount: 1, fields: [{ label: 'Email Address', controlType: 'email' }], buttons: [btn('Sign In'), btn('Create an account', { isLink: true })] }), indigo);
    assert.equal(r.state, 'SIGN_IN_FORM');
    assert.ok(r.createLink);
  });
  test('signed-in application form', () => {
    const r = classifyPage(page({ fields: [...manyFields, { label: 'Resume/CV', controlType: 'file' }], buttons: [btn('Sign Out', { isLink: true })] }), indigo);
    assert.equal(r.state, 'APPLICATION_FORM');
    assert.equal(r.loggedIn, true);
  });
});

describe('outcomes are judged on evidence', () => {
  test('registration: duplicate account message', () => {
    assert.equal(inspectRegistrationOutcome(page({ text: 'An account with this email address already exists. Please sign in.', passwordCount: 2 }), indigo).outcome, 'DUPLICATE');
  });
  test('registration: still on the form with errors -> validation error', () => {
    const r = inspectRegistrationOutcome(page({ passwordCount: 2, fields: [{ label: 'Retype Email Address', controlType: 'email', error: 'Email addresses do not match.' }], buttons: [{ text: 'Create Account', isLink: false }] }), indigo);
    assert.equal(r.outcome, 'VALIDATION_ERROR');
  });
  test('registration: nothing recognisable -> unknown (never assumed created)', () => {
    assert.equal(inspectRegistrationOutcome(page({ text: 'Loading...' }), indigo).outcome, 'UNKNOWN');
  });
  test('submission: confirmation text and reference number', () => {
    const r = classifySubmission(page({ text: 'Thank you for applying! Application reference number: IGA-1042' }), indigo);
    assert.equal(r.outcome, 'CONFIRMED');
    assert.equal(r.reference, 'IGA-1042');
  });
  test('submission: the form disappearing is not success', () => {
    assert.equal(classifySubmission(page({ text: 'Home' }), indigo, { formFieldCountBefore: 40 }).outcome, 'UNKNOWN');
  });
  test('submission: errors with the form still present', () => {
    const r = classifySubmission(page({ fields: manyFields, errors: ['Please correct the errors below'] }), indigo, { formFieldCountBefore: 10 });
    assert.equal(r.outcome, 'VALIDATION_ERROR');
  });
  test('submission: already applied', () => assert.equal(classifySubmission(page({ text: 'You have already applied for this job.' }), indigo).outcome, 'DUPLICATE'));
});
