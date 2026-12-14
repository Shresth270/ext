// Finds the submit button, presses it (only after the user approved), and
// works out what actually happened. A click, a navigation or a vanished form
// is NOT proof of success; we look for explicit confirmation evidence.
const { detect } = require('./formDetector');
const { detectChallenge } = require('./challengeDetector');
const { clickButton } = require('./formFiller');

function findButton(inspection, pattern, { preferInForm = true } = {}) {
  const candidates = inspection.buttons.filter((b) => !b.disabled && pattern.test(b.text.trim()));
  if (candidates.length === 0) return null;
  const inForm = candidates.filter((b) => b.inForm && !b.isLink);
  const pool = preferInForm && inForm.length ? inForm : candidates;
  // Prefer the last matching button (submit buttons sit at the end of forms).
  return pool[pool.length - 1];
}

async function waitForSettle(page, timeoutMs = 15000) {
  try {
    await page.waitForLoadState('domcontentloaded', { timeout: timeoutMs });
    await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 8000) });
  } catch {
    /* some portals keep connections open; continue with what we have */
  }
}

/**
 * Classify the page after a submission.
 * @returns {{ outcome: 'CONFIRMED'|'VALIDATION_ERROR'|'DUPLICATE'|'CHALLENGE'|'UNKNOWN', reference: string|null, evidence: string|null, errors: string[], challenge: object|null }}
 */
function classifySubmission(inspection, adapter, { formFieldCountBefore = 0 } = {}) {
  const text = inspection.text || '';
  const challenge = detectChallenge(inspection);
  if (challenge.blocking && challenge.type !== 'OTP' && challenge.type !== 'EMAIL_VERIFICATION') {
    return { outcome: 'CHALLENGE', reference: null, evidence: null, errors: [], challenge };
  }
  const confirm = adapter.confirmationText.map((re) => text.match(re)).find(Boolean);
  const refMatch = text.match(adapter.referencePattern);
  if (confirm) {
    return { outcome: 'CONFIRMED', reference: refMatch ? refMatch[3] : null, evidence: confirm[0].slice(0, 200), errors: [], challenge: null };
  }
  const dup = adapter.duplicateApplicationText.map((re) => text.match(re)).find(Boolean);
  if (dup) return { outcome: 'DUPLICATE', reference: null, evidence: dup[0], errors: [], challenge: null };

  const fieldErrors = inspection.fields.filter((f) => f.error).map((f) => `${f.label}: ${f.error}`);
  const errors = [...inspection.errors, ...fieldErrors];
  const formStillThere = inspection.fields.length >= Math.max(3, Math.floor(formFieldCountBefore * 0.5));
  if (errors.length && formStillThere) {
    return { outcome: 'VALIDATION_ERROR', reference: null, evidence: null, errors: errors.slice(0, 20), challenge: null };
  }
  return { outcome: 'UNKNOWN', reference: refMatch ? refMatch[3] : null, evidence: null, errors: errors.slice(0, 20), challenge: null };
}

async function pressSubmit(session, page, button) {
  // Portals sometimes ask "Are you sure?" — the user already approved.
  session.acceptNextDialog = true;
  await clickButton(page, button);
  await waitForSettle(page);
  session.acceptNextDialog = false;
}

async function inspectAfterSubmit(page, adapter, formFieldCountBefore) {
  const inspection = await detect(page);
  return { inspection, result: classifySubmission(inspection, adapter, { formFieldCountBefore }) };
}

module.exports = { findButton, pressSubmit, inspectAfterSubmit, classifySubmission, waitForSettle };
