// Autopilot: reads the portal's verification email from the user's Gmail —
// a one-time code to type in, or a verification link to open.
//
// The code / link is used once, in memory. It is never stored, returned by
// the API or written to logs. Only the Gmail message id is kept (in the live
// session) so the same email is not used twice.
const env = require('../../config/env');
const logger = require('../../config/logger');
const { searchMessages, getMessageText } = require('./gmailClient');
const { normalizeOption } = require('../../utils/normalize');

const CODE_AFTER = /(?:code|otp|passcode|pass code|one[- ]time (?:password|pin|code)|\bpin\b)[^0-9]{0,40}?\b(\d{4,8})\b/i;
const CODE_BEFORE = /\b(\d{4,8})\b[^0-9]{0,12}(?:is|as) (?:your|the)\s+(?:[a-z-]+\s+){0,2}(?:code|otp|passcode|pin)\b/i;
const OTP_WORDS = /\b(otp|one[- ]time|passcode|verification code|security code|confirmation code|access code|code)\b/i;
const LINK_WORDS = /\b(verify|verification|activate|activation|confirm|validate)\b/i;
const LINK_PATH = /verif|activat|confirm|validat|token|register/i;

function baseDomain(host) {
  const parts = String(host || '').toLowerCase().split('.').filter(Boolean);
  if (parts.length <= 2 || /^\d+$/.test(parts[parts.length - 1])) return parts.join('.');
  return parts.slice(-2).join('.');
}

function companyTokens(name) {
  return normalizeOption(name || '')
    .split(' ')
    .filter((t) => t.length > 2 && !['ltd', 'limited', 'pvt', 'private', 'inc', 'the', 'group', 'aviation', 'company'].includes(t));
}

function extractCode(text) {
  if (!text) return null;
  const t = String(text).replace(/\s+/g, ' ');
  const m = t.match(CODE_BEFORE) || t.match(CODE_AFTER);
  return m ? m[1] : null;
}

function extractLink(text, portalHost) {
  const urls = String(text || '').match(/https?:\/\/[^\s"'<>)\]]+/g) || [];
  const portal = baseDomain(portalHost);
  let best = null;
  for (const raw of urls) {
    let u;
    try {
      u = new URL(raw.replace(/[.,;]+$/, ''));
    } catch {
      continue;
    }
    let score = 0;
    if (LINK_PATH.test(u.pathname + u.search)) score += 2;
    if (portal && baseDomain(u.hostname) === portal) score += 2;
    if (/unsubscribe|privacy|terms|logo|facebook|twitter|linkedin|instagram/i.test(u.href)) score -= 5;
    if (score >= 2 && (!best || score > best.score)) best = { url: u.toString(), score };
  }
  return best ? best.url : null;
}

// How likely a message is the portal's verification email.
function relevance(msg, app, kind) {
  const head = `${msg.from || ''} ${msg.subject || ''}`.toLowerCase();
  const all = `${head} ${msg.snippet || ''}`;
  let s = 0;
  const domain = baseDomain(app.portalHost);
  if (domain && !/^\d+(\.\d+)*$/.test(domain) && head.includes(domain)) s += 2;
  if (companyTokens(app.companyName).some((t) => head.includes(t))) s += 2;
  if (kind === 'CODE' && OTP_WORDS.test(all)) s += 1;
  if (kind === 'LINK' && LINK_WORDS.test(all)) s += 1;
  return s;
}

/**
 * One look at the inbox.
 * @returns {Promise<{messageId, code?, url?, from, subject}|null>}
 */
async function findOnce(userId, app, { kind, since, used }) {
  const after = Math.floor((since.getTime() - 60 * 1000) / 1000);
  const words = kind === 'CODE' ? '(code OR otp OR passcode OR "one-time" OR verification OR pin)' : '(verify OR verification OR activate OR confirm OR validate)';
  const messages = await searchMessages(userId, `after:${after} ${words}`, 10);
  if (!messages) return null;
  const candidates = messages
    .filter((m) => !used.has(m.id) && m.date && m.date.getTime() >= since.getTime() - 60 * 1000)
    .map((m) => ({ m, score: relevance(m, app, kind) }))
    .filter((c) => c.score >= 1)
    .sort((a, b) => b.score - a.score || b.m.date - a.m.date);
  for (const { m } of candidates) {
    if (kind === 'CODE') {
      let code = extractCode(`${m.subject} ${m.snippet}`);
      if (!code) code = extractCode(await getMessageText(userId, m.id));
      if (code) return { messageId: m.id, code, from: m.from, subject: m.subject };
    } else {
      let url = extractLink(m.snippet, app.portalHost);
      if (!url) url = extractLink(await getMessageText(userId, m.id), app.portalHost);
      if (url) return { messageId: m.id, url, from: m.from, subject: m.subject };
    }
  }
  return null;
}

/**
 * Wait until the verification email arrives (or time runs out).
 * kind: 'CODE' | 'LINK'. `used`: Set of Gmail message ids already used.
 */
async function waitForVerification(userId, app, { kind, since, used = new Set(), timeoutSeconds = env.AUTOPILOT_EMAIL_WAIT_SECONDS }) {
  const deadline = Date.now() + timeoutSeconds * 1000;
  const interval = env.AUTOPILOT_EMAIL_POLL_SECONDS * 1000;
  for (;;) {
    try {
      const found = await findOnce(userId, app, { kind, since, used });
      if (found) return found;
    } catch (err) {
      logger.warn('Reading Gmail for verification failed', { applicationId: String(app._id), code: err.code, err: err.message });
      if (err.code === 'GMAIL_AUTH_FAILED') return null;
    }
    if (Date.now() + interval > deadline) return null;
    await new Promise((r) => setTimeout(r, interval));
  }
}

module.exports = { waitForVerification, extractCode, extractLink, relevance, baseDomain };
