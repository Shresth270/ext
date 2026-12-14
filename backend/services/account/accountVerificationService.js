// Decides whether a registration / verification step actually succeeded,
// based on what the portal shows — never on the fact that we clicked.
const { detectChallenge } = require('../browser/challengeDetector');
const { classifyPage } = require('./accountDetectionService');
const { clickButton, FillError } = require('../browser/formFiller');
const { detect } = require('../browser/formDetector');
const { normalizeLabel } = require('../../utils/normalize');

const VERIFY_BUTTON = /^(verify|submit|continue|confirm|validate)( (otp|code|email))?$/i;

/**
 * @returns {{ outcome: 'CREATED'|'LOGGED_IN'|'EMAIL_VERIFICATION_REQUIRED'|'OTP_REQUIRED'|'PENDING_APPROVAL'|'DUPLICATE'|'VALIDATION_ERROR'|'CHALLENGE'|'UNKNOWN', message: string|null, errors: string[] }}
 */
function inspectRegistrationOutcome(inspection, adapter) {
  const text = inspection.text || '';
  const challenge = detectChallenge(inspection);
  const page = classifyPage(inspection, adapter);

  if (adapter.accountExistsText.some((re) => re.test(text))) return { outcome: 'DUPLICATE', message: 'The portal says an account already exists for this email', errors: [] };
  if (challenge.blocking && challenge.type === 'OTP') return { outcome: 'OTP_REQUIRED', message: 'The portal asks for a one-time code', errors: [] };
  if (challenge.blocking && challenge.type === 'EMAIL_VERIFICATION') return { outcome: 'EMAIL_VERIFICATION_REQUIRED', message: 'The portal sent a verification email', errors: [] };
  if (challenge.blocking && !challenge.embedded) return { outcome: 'CHALLENGE', message: 'Human verification shown', errors: [], challenge };

  const errors = [...(inspection.errors || []), ...(inspection.fields || []).filter((f) => f.error).map((f) => `${f.label}: ${f.error}`)];
  if (page.state === 'REGISTRATION_FORM' && errors.length) return { outcome: 'VALIDATION_ERROR', message: 'The portal rejected some details', errors };
  if (adapter.pendingApprovalText.some((re) => re.test(text))) return { outcome: 'PENDING_APPROVAL', message: 'The account is pending approval by the company', errors: [] };
  if (adapter.registrationSuccessText.some((re) => re.test(text))) return { outcome: page.loggedIn ? 'LOGGED_IN' : 'CREATED', message: 'The portal confirmed the account', errors: [] };
  if (page.loggedIn) return { outcome: 'LOGGED_IN', message: 'Signed in after registration', errors: [] };
  if (page.state === 'REGISTRATION_FORM' && challenge.embedded) return { outcome: 'CHALLENGE', message: 'The verification checkbox may not have been completed', errors, challenge };
  return { outcome: 'UNKNOWN', message: null, errors };
}

function findOtpField(inspection) {
  return (inspection.fields || []).find(
    (f) => f.autocomplete === 'one-time-code' || /\b(otp|one time (password|code)|verification code|security code|passcode|code)\b/.test(normalizeLabel(f.label))
  );
}

// Types the OTP the user gave us into the page and presses the verify button.
// The OTP is not stored or logged anywhere.
async function enterOtp(page, otp, { fillField }) {
  const inspection = await detect(page);
  const field = findOtpField(inspection);
  if (!field) throw new FillError('FORM_FIELD_NOT_FOUND', 'Could not find the code field on the page. Enter it in the live browser instead.');
  await fillField(page, field, { kind: 'secret', secret: otp });
  const button = inspection.buttons.find((b) => VERIFY_BUTTON.test(b.text) && !b.disabled);
  if (!button) throw new FillError('FORM_FIELD_NOT_FOUND', 'Could not find the Verify button. Press it in the live browser.');
  await clickButton(page, button);
}

module.exports = { inspectRegistrationOutcome, enterOtp, findOtpField };
