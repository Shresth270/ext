// Recognises human-verification challenges so the workflow can PAUSE and
// hand the browser to the user. It never interacts with a challenge, never
// reads challenge tokens and never tries to solve anything.
//
// Several independent signals are combined. A single unrelated iframe is not
// treated as a CAPTCHA, and an invisible reCAPTCHA v3 badge on its own is not
// a blocking challenge (there is nothing for a human to do).

const TEXT_SIGNALS = [
  { re: /\b(verify|confirm) (that )?you('| a)re (a )?human\b/i, type: 'BOT_INTERSTITIAL' },
  { re: /\bi'?m not a robot\b/i, type: 'RECAPTCHA' },
  { re: /\bare you a robot\b/i, type: 'BOT_INTERSTITIAL' },
  { re: /\bchecking (if the site connection is secure|your browser)\b/i, type: 'BOT_INTERSTITIAL' },
  { re: /\bunusual (traffic|activity)\b/i, type: 'BOT_INTERSTITIAL' },
  { re: /\bcomplete the security check\b/i, type: 'BOT_INTERSTITIAL' },
  { re: /\bpress (and|&) hold\b/i, type: 'BOT_INTERSTITIAL' },
  { re: /\b(select|click on) all (images|squares)\b/i, type: 'IMAGE_CHALLENGE' },
  { re: /\btype the (characters|text) (you see|in the image)\b/i, type: 'IMAGE_CHALLENGE' },
];

const ACCESS_DENIED_RE = /\b(access denied|you have been blocked|request blocked|forbidden|automated (access|requests?) (is|are) not (allowed|permitted))\b/i;
const EMAIL_VERIFY_RE = /\b(verify your email|check your (email|inbox)|we('ve| have) sent (you )?(a|an) (verification|confirmation) (link|email)|activate your account|click the link in the email)\b/i;
const OTP_TEXT_RE = /\b(enter (the )?(otp|one[- ]time (password|code)|verification code|security code|passcode)|we('ve| have) sent (you )?(a|an) (otp|code|passcode|one[- ]time (password|code|passcode)))\b/i;

/**
 * @param {object} inspection result of formDetector.detect (or pageInspector)
 * @param {object} meta { frameUrls: string[], title: string, httpStatus?: number }
 * @returns {{ blocking: boolean, type: string|null, signals: string[], requiresLiveBrowser: boolean }}
 */
function detectChallenge(inspection, meta = {}) {
  const signals = [];
  const c = inspection.challenge || {};
  const frameUrls = meta.frameUrls || inspection.frameUrls || [];
  const text = `${inspection.title || ''}\n${inspection.text || ''}`.slice(0, 20000);

  const frameHas = (re) => frameUrls.some((u) => re.test(u));
  const recaptchaAnchor = frameHas(/recaptcha\/(api2|enterprise)\/anchor/);
  const recaptchaBframe = frameHas(/recaptcha\/(api2|enterprise)\/bframe/);
  const hcaptchaFrame = frameHas(/hcaptcha\.com/);
  const turnstileFrame = frameHas(/challenges\.cloudflare\.com/);

  let type = null;

  if (c.cloudflareInterstitial || /^just a moment\.\.\.$/i.test(String(inspection.title || '').trim())) {
    signals.push('cloudflare-interstitial');
    type = 'BOT_INTERSTITIAL';
  }
  if (c.turnstileWidget || turnstileFrame) {
    signals.push('turnstile-widget');
    type = type || 'TURNSTILE';
  }
  if (c.hcaptchaWidget || hcaptchaFrame) {
    signals.push('hcaptcha-widget');
    type = type || 'HCAPTCHA';
  }
  if ((c.recaptchaWidget || recaptchaAnchor) && !c.recaptchaBadgeOnly) {
    signals.push('recaptcha-checkbox');
    type = type || 'RECAPTCHA';
  }
  if (c.recaptchaChallengeFrame || recaptchaBframe) {
    signals.push('recaptcha-image-challenge');
    type = 'RECAPTCHA';
  }
  if (c.genericCaptchaImage) {
    signals.push('captcha-image');
    type = type || 'IMAGE_CHALLENGE';
  }
  for (const s of TEXT_SIGNALS) {
    if (s.re.test(text)) {
      signals.push(`text:${s.type}`);
      type = type || s.type;
    }
  }

  // Few fields + challenge text = interstitial page that blocks everything.
  if (!type && ACCESS_DENIED_RE.test(text) && (inspection.fields || []).length < 3) {
    return { blocking: true, type: 'ACCESS_RESTRICTED', signals: ['access-denied-text'], requiresLiveBrowser: false };
  }
  if (meta.httpStatus === 403 || meta.httpStatus === 429) {
    signals.push(`http-${meta.httpStatus}`);
    if (!type && (inspection.fields || []).length < 3) type = 'ACCESS_RESTRICTED';
  }

  if (type) {
    // A text-only signal must be backed by something structural, or by a
    // page with almost no form fields, to avoid false positives from a FAQ
    // that merely mentions "I'm not a robot".
    const structural = signals.some((s) => !s.startsWith('text:'));
    const sparsePage = (inspection.fields || []).length <= 3;
    if (!structural && !sparsePage) {
      return { blocking: false, type: null, signals, requiresLiveBrowser: false };
    }
    // A checkbox CAPTCHA inside a normal form (e.g. on the registration page)
    // stays on screen after it is solved, so "is it still there?" cannot tell
    // us whether it was solved. For these, success is judged by the portal's
    // response after the user-approved submit.
    const embedded = ['RECAPTCHA', 'HCAPTCHA', 'TURNSTILE'].includes(type) && (inspection.fields || []).length > 3 && !signals.includes('recaptcha-image-challenge');
    return { blocking: true, type, signals, embedded, requiresLiveBrowser: type !== 'ACCESS_RESTRICTED' };
  }

  if (c.otpInput || OTP_TEXT_RE.test(text)) {
    return { blocking: true, type: 'OTP', signals: ['otp-input'], requiresLiveBrowser: false };
  }
  if (EMAIL_VERIFY_RE.test(text)) {
    return { blocking: true, type: 'EMAIL_VERIFICATION', signals: ['email-verification-text'], requiresLiveBrowser: false };
  }
  return { blocking: false, type: null, signals, requiresLiveBrowser: false };
}

// Challenges that need a person in the live browser.
function isHumanVerification(type) {
  return ['RECAPTCHA', 'HCAPTCHA', 'TURNSTILE', 'IMAGE_CHALLENGE', 'BOT_INTERSTITIAL'].includes(type);
}

module.exports = { detectChallenge, isHumanVerification };
