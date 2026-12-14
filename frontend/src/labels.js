// Human-readable names for workflow vocabulary (kept in sync with
// backend/models/enums.js; GET /api/meta returns the raw lists).
export const STAGE_LABELS = {
  APPLICATION_CREATED: 'Created',
  OPENING_COMPANY_PORTAL: 'Opening company portal',
  CHECKING_ACCOUNT_STATUS: 'Checking account status',
  ACCOUNT_LOGIN_REQUIRED: 'Sign-in required',
  ACCOUNT_CREATION_REQUIRED: 'Account creation required',
  FILLING_ACCOUNT_DETAILS: 'Filling account details',
  ACCOUNT_REVIEW_REQUIRED: 'Review new account',
  ACCOUNT_SUBMISSION_PENDING: 'Creating account',
  EMAIL_VERIFICATION_REQUIRED: 'Email verification required',
  OTP_VERIFICATION_REQUIRED: 'One-time code required',
  CAPTCHA_REQUIRED: 'Human verification required',
  HUMAN_ACTION_REQUIRED: 'Your action required',
  ACCOUNT_CREATED: 'Account created',
  ACCOUNT_VERIFIED: 'Account verified',
  OPENING_JOB_APPLICATION: 'Opening job application',
  DETECTING_FORM_FIELDS: 'Detecting form fields',
  MAPPING_PROFILE_DATA: 'Mapping profile data',
  FILLING_APPLICATION: 'Filling application',
  DOCUMENT_UPLOAD_REQUIRED: 'Document required',
  MANUAL_INPUT_REQUIRED: 'Fields need your input',
  VALIDATING_APPLICATION: 'Validating application',
  APPLICATION_REVIEW_REQUIRED: 'Waiting for your review',
  SUBMISSION_PENDING: 'Preparing submission',
  SUBMITTING_APPLICATION: 'Submitting',
  SUBMISSION_CONFIRMED: 'Submitted — confirmed by portal',
  AWAITING_CONFIRMATION_EMAIL: 'Awaiting confirmation email',
  CONFIRMATION_RECEIVED: 'Confirmation email received',
  APPLICATION_FAILED: 'Failed',
  APPLICATION_BLOCKED: 'Blocked',
  VERIFICATION_EXPIRED: 'Verification expired',
  APPLICATION_OUTCOME_UNKNOWN: 'Outcome unknown',
};

export const WAITING = new Set(['ACCOUNT_LOGIN_REQUIRED', 'ACCOUNT_REVIEW_REQUIRED', 'EMAIL_VERIFICATION_REQUIRED', 'OTP_VERIFICATION_REQUIRED', 'CAPTCHA_REQUIRED', 'HUMAN_ACTION_REQUIRED', 'DOCUMENT_UPLOAD_REQUIRED', 'MANUAL_INPUT_REQUIRED', 'APPLICATION_REVIEW_REQUIRED', 'VERIFICATION_EXPIRED']);
export const BAD = new Set(['APPLICATION_FAILED', 'APPLICATION_BLOCKED', 'APPLICATION_OUTCOME_UNKNOWN']);
export const GOOD = new Set(['SUBMISSION_CONFIRMED', 'AWAITING_CONFIRMATION_EMAIL', 'CONFIRMATION_RECEIVED']);

export function stageTone(stage) {
  if (GOOD.has(stage)) return 'good';
  if (BAD.has(stage)) return 'bad';
  if (WAITING.has(stage)) return 'warn';
  return 'info';
}

export const FIELD_STATUS_LABELS = {
  FILLED: 'Filled',
  NEEDS_USER_INPUT: 'Needs input',
  NEEDS_USER_CONFIRMATION: 'Needs confirmation',
  UNSUPPORTED_FIELD: 'Unsupported field',
  AMBIGUOUS_MAPPING: 'Ambiguous',
  OPTIONAL_NOT_FILLED: 'Optional — blank',
  VALIDATION_ERROR: 'Validation error',
  WAITING_FOR_VERIFICATION: 'Waiting for verification',
};

export const SUBMISSION_LABELS = {
  NOT_SUBMITTED: 'Not submitted',
  SUBMISSION_PENDING: 'Submission pending',
  SUBMITTED_AWAITING_CONFIRMATION: 'Submitted, awaiting confirmation',
  SUBMISSION_CONFIRMED_BY_PORTAL: 'Confirmed by portal',
  CONFIRMATION_EMAIL_RECEIVED: 'Confirmation email received',
  SUBMISSION_FAILED: 'Submission failed',
  SUBMISSION_OUTCOME_UNKNOWN: 'Outcome unknown',
};

export const EMAIL_LABELS = {
  NOT_CONNECTED: 'Email tracking unavailable (Gmail not connected)',
  NOT_STARTED: '—',
  AWAITING_CONFIRMATION_EMAIL: 'Awaiting confirmation email',
  CONFIRMATION_EMAIL_RECEIVED: 'Confirmation email received',
  EMAIL_VERIFICATION_REQUIRED: 'Email verification required',
  NO_MATCHING_CONFIRMATION: 'No matching confirmation found',
  STATUS_UNCERTAIN: 'Application status uncertain',
};

export function money(n) {
  if (n === null || n === undefined || n === '') return '—';
  return `₹${Number(n).toLocaleString('en-IN')}`;
}

export function when(d) {
  if (!d) return '—';
  return new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}
