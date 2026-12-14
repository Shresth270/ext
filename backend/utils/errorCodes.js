// Every failure the workflow can hit has a stable, safe error code and a
// user-friendly message. The code is stored on the application; the message is
// what the dashboard shows. Neither ever contains credentials or personal data.
const ERROR_CODES = Object.freeze({
  INVALID_URL: 'The job application link is not a valid http(s) URL.',
  URL_NOT_ALLOWED: 'This address cannot be automated (private or local network addresses are blocked).',
  UNSUPPORTED_WEBSITE: 'This website could not be understood well enough to automate safely.',
  WEBSITE_UNAVAILABLE: 'The company website did not load. It may be down or blocking automated browsers.',
  ACCOUNT_ALREADY_EXISTS: 'The portal says an account already exists for this email. Sign in instead of registering again.',
  LOGIN_FAILED: 'Signing in did not succeed. Check the credentials and try again in the live browser.',
  REGISTRATION_VALIDATION_ERROR: 'The portal rejected some registration details. Review the highlighted fields.',
  PASSWORD_POLICY_FAILED: "The password does not meet this portal's rules.",
  EMAIL_VERIFICATION_FAILED: 'The portal did not accept the email verification.',
  OTP_REQUIRED: 'The portal needs a one-time code.',
  CAPTCHA_REQUIRED: 'The portal is showing a human-verification check. Complete it in the live browser.',
  BOT_DETECTED: 'The portal is blocking automated access. The workflow has stopped safely.',
  ACCESS_PROHIBITED: 'The portal does not allow this access. The workflow has stopped safely.',
  SESSION_ONLY_LINK:
    'This job link only works in the browser it was copied from (it carries a session token). Add the application again with the job\'s shareable link — one that contains "career_job_req_id=" or "jobId=".',
  PORTAL_SESSION_EXPIRED: 'The careers site showed "The requested operation is not available" (an expired page).',
  AUTOMATED_SIGN_IN_BLOCKED:
    'This careers site signs you in with an account provider that refuses automated browsers. Job Maxxxing does not work around that security check, so apply on this site yourself in your normal browser.',
  SESSION_TIMEOUT: 'The browser session timed out. Progress was saved; resume to reopen the portal.',
  SESSION_LOST: 'The browser session was lost (for example after a server restart). Progress was saved.',
  BROWSER_CRASH: 'The automated browser stopped unexpectedly. Progress was saved.',
  FORM_FIELD_NOT_FOUND: 'A field could not be found on the page any more.',
  DROPDOWN_OPTION_UNAVAILABLE: 'None of the dropdown options matched the profile value.',
  UNSUPPORTED_CUSTOM_INPUT: 'This control type cannot be filled automatically.',
  FILE_UPLOAD_FAILED: 'The document could not be uploaded.',
  FILE_TYPE_REJECTED: 'The portal does not accept this file type.',
  FILE_SIZE_REJECTED: 'The file is larger than the portal allows.',
  REQUIRED_FIELD_MISSING: 'Some required fields are still empty.',
  WEBSITE_VALIDATION_FAILED: 'The portal reported validation errors.',
  DUPLICATE_APPLICATION_WARNING: 'The portal says you may have already applied for this job.',
  SUBMISSION_TIMEOUT: 'The portal did not respond after submission. The result is unknown; it was not resubmitted.',
  UNKNOWN_SUBMISSION_RESULT: 'The submission result could not be confirmed. Check the portal before trying again.',
  GMAIL_AUTH_FAILED: 'Gmail authorization failed or was revoked.',
  CONFIRMATION_EMAIL_NOT_FOUND: 'No matching confirmation email was found in the tracking window.',
  CANCELLED_BY_USER: 'You cancelled this application.',
  HUMAN_ACTION_EXPIRED: 'The verification step expired before it was completed.',
  TOO_MANY_ATTEMPTS: 'Verification failed several times. The workflow has stopped safely.',
  CONCURRENCY_LIMIT: 'Too many automations are running. Try again in a few minutes.',
  INTERNAL_ERROR: 'Something went wrong on our side. Progress was saved.',
});

function messageFor(code) {
  return ERROR_CODES[code] || ERROR_CODES.INTERNAL_ERROR;
}

module.exports = { ERROR_CODES, messageFor };
