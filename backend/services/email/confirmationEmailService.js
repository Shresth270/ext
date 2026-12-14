// Finds the confirmation email for a submitted application.
//
// An email only counts as the confirmation when there is enough evidence:
//   - it arrived after the submission
//   - it reads like an APPLICATION confirmation (not "verify your email",
//     not an OTP, not a newsletter) — the word "registered" alone is ignored
//   - it comes from the company / portal domain or names the company
//   - ideally it mentions the job title or the portal's reference number
// If two applications to the same company could match, it is "uncertain".
const env = require('../../config/env');
const logger = require('../../config/logger');
const { Application, EmailConnection } = require('../../models');
const { searchMessages } = require('./gmailClient');
const status = require('../application/applicationStatusService');
const { notify } = require('../notifications/notificationService');
const { normalizeOption } = require('../../utils/normalize');

const ACCOUNT_EMAIL_RE = /\b(verify (your )?email|confirm (your )?(email|account)|activate (your )?account|verification (code|link)|one[- ]time (password|passcode|code)|\botp\b|passcode|reset (your )?password|welcome to)\b/i;
const APPLICATION_EMAIL_RE = /\b(thank you for (applying|your application|your interest in)|application (received|submitted|confirmation|acknowledg(e)?ment)|we (have )?received your application|your application (for|to|has been)|successfully (applied|submitted))\b/i;
const STOP_WORDS = new Set(['and', 'the', 'for', 'of', 'in', 'at', 'to', 'a', 'an', 'senior', 'junior', 'i', 'ii', 'iii']);

function classifyEmail({ subject, snippet }) {
  const text = `${subject || ''} ${snippet || ''}`;
  if (APPLICATION_EMAIL_RE.test(text)) return 'APPLICATION_CONFIRMATION';
  if (ACCOUNT_EMAIL_RE.test(text)) return 'ACCOUNT_EMAIL';
  return 'OTHER';
}

function senderDomain(from) {
  const m = String(from || '').match(/@([a-z0-9.-]+)/i);
  return m ? m[1].toLowerCase() : null;
}

function baseDomain(host) {
  const parts = String(host || '').toLowerCase().split('.').filter(Boolean);
  return parts.slice(-2).join('.');
}

function companyTokens(name) {
  return normalizeOption(name)
    .split(' ')
    .filter((t) => t.length > 2 && !STOP_WORDS.has(t) && !['ltd', 'limited', 'pvt', 'private', 'inc', 'group', 'company', 'technologies'].includes(t));
}

/**
 * Score how well one email matches one application.
 * @returns {{ score: number, reasons: string[], kind: string }}
 */
function scoreEmail(email, app) {
  const reasons = [];
  const kind = classifyEmail(email);
  if (kind !== 'APPLICATION_CONFIRMATION') return { score: 0, reasons: [`Not an application confirmation (${kind})`], kind };
  const submittedAt = app.submitAttemptedAt || app.submittedAt;
  if (submittedAt && new Date(email.date) < new Date(new Date(submittedAt).getTime() - 2 * 60 * 1000)) {
    return { score: 0, reasons: ['Arrived before the submission'], kind };
  }
  let score = 0.3;
  reasons.push('Reads like an application confirmation');
  const text = normalizeOption(`${email.subject} ${email.snippet} ${email.from}`);
  const domain = senderDomain(email.from);
  const tokens = companyTokens(app.companyName);
  if (domain && (baseDomain(domain) === baseDomain(app.portalHost) || tokens.some((t) => domain.includes(t)))) {
    score += 0.3;
    reasons.push('Sent from the company / portal domain');
  } else if (tokens.length && tokens.every((t) => text.includes(t))) {
    score += 0.2;
    reasons.push('Mentions the company name');
  }
  const titleTokens = normalizeOption(app.jobTitle).split(' ').filter((t) => t.length > 2 && !STOP_WORDS.has(t));
  if (titleTokens.length && titleTokens.filter((t) => text.includes(t)).length >= Math.ceil(titleTokens.length * 0.6)) {
    score += 0.25;
    reasons.push('Mentions the job title');
  }
  if (app.portalReference && text.includes(normalizeOption(app.portalReference))) {
    score += 0.4;
    reasons.push('Contains the portal reference number');
  }
  return { score: Math.min(score, 1), reasons, kind };
}

const MATCH_THRESHOLD = 0.6;

async function checkApplication(app) {
  const since = Math.floor(new Date(app.submitAttemptedAt || app.emailTrackingStartedAt || app.createdAt).getTime() / 1000) - 120;
  const tokens = companyTokens(app.companyName);
  const query = `after:${since} -in:chats ${tokens.length ? `(${tokens.map((t) => `"${t}"`).join(' OR ')} OR from:${baseDomain(app.portalHost)})` : ''}`.trim();
  let emails;
  try {
    emails = await searchMessages(app.user, query, 25);
  } catch (err) {
    if (err.code === 'GMAIL_AUTH_FAILED') {
      await EmailConnection.updateOne({ user: app.user }, { $set: { status: 'REVOKED', lastError: 'Authorization failed' } });
      await status.update(app, { emailStatus: 'STATUS_UNCERTAIN' });
      await status.recordError(app, 'GMAIL_AUTH_FAILED');
    }
    throw err;
  }
  await EmailConnection.updateOne({ user: app.user }, { $set: { lastSyncAt: new Date() } });
  if (emails === null) {
    await status.update(app, { emailStatus: 'NOT_CONNECTED' });
    return null;
  }

  const scored = emails.map((e) => ({ email: e, ...scoreEmail(e, app) })).filter((s) => s.score >= MATCH_THRESHOLD).sort((a, b) => b.score - a.score);
  if (scored.length === 0) {
    const windowEnd = new Date(app.emailTrackingStartedAt || app.submittedAt || app.updatedAt).getTime() + env.CONFIRMATION_EMAIL_WINDOW_HOURS * 3600 * 1000;
    if (Date.now() > windowEnd) {
      await status.update(app, { emailStatus: 'NO_MATCHING_CONFIRMATION' });
      await status.recordError(app, 'CONFIRMATION_EMAIL_NOT_FOUND');
    }
    return null;
  }
  const best = scored[0];
  // Ambiguity check: another application to the same company in the same
  // window that this email could equally belong to.
  const siblings = await Application.countDocuments({
    _id: { $ne: app._id },
    user: app.user,
    portalHost: app.portalHost,
    submitAttemptedAt: { $gte: new Date(Date.now() - 7 * 24 * 3600 * 1000) },
  });
  const specific = best.reasons.includes('Mentions the job title') || best.reasons.includes('Contains the portal reference number');
  if (siblings > 0 && !specific) {
    await status.update(app, { emailStatus: 'STATUS_UNCERTAIN' });
    return { uncertain: true, candidate: best };
  }

  await status.update(app, {
    emailStatus: 'CONFIRMATION_EMAIL_RECEIVED',
    submissionStatus: 'CONFIRMATION_EMAIL_RECEIVED',
    confirmationEmail: { messageId: best.email.id, from: best.email.from, subject: (best.email.subject || '').slice(0, 300), receivedAt: best.email.date, matchScore: best.score, matchReasons: best.reasons },
  });
  if (['AWAITING_CONFIRMATION_EMAIL', 'APPLICATION_OUTCOME_UNKNOWN', 'SUBMISSION_CONFIRMED'].includes(app.stage)) {
    await status.setStage(app, 'CONFIRMATION_RECEIVED', { note: `Matched: ${best.email.subject}`.slice(0, 200) });
  }
  await notify(app.user, { applicationId: app._id, type: 'CONFIRMATION_RECEIVED', title: `${app.companyName}: confirmation email received`, message: best.email.subject || 'Confirmation received' });
  return best;
}

// Called by the background poller.
async function pollAll() {
  const apps = await Application.find({
    emailStatus: { $in: ['AWAITING_CONFIRMATION_EMAIL', 'STATUS_UNCERTAIN'] },
    submitAttemptedAt: { $ne: null },
    stage: { $in: ['AWAITING_CONFIRMATION_EMAIL', 'APPLICATION_OUTCOME_UNKNOWN', 'SUBMISSION_CONFIRMED'] },
  }).limit(100);
  let matched = 0;
  for (const app of apps) {
    try {
      if (await checkApplication(app)) matched += 1;
    } catch (err) {
      logger.warn('Confirmation email check failed', { applicationId: String(app._id), err: err.message });
    }
  }
  return { checked: apps.length, matched };
}

// For the optional email-verification assist: newest verification link from
// the portal's domain received after the registration was submitted.
async function findVerificationLink(userId, app) {
  const domain = baseDomain(app.portalHost);
  const since = Math.floor((Date.now() - 2 * 3600 * 1000) / 1000);
  const emails = await searchMessages(userId, `after:${since} (verify OR activate OR confirm) from:${domain}`, 10);
  if (!emails) return null;
  for (const e of emails) {
    const m = String(e.snippet).match(/https:\/\/[^\s"<>]+/);
    if (m) {
      try {
        const u = new URL(m[0]);
        if (baseDomain(u.hostname) === domain) return { url: u.toString(), from: e.from, subject: e.subject };
      } catch {
        /* not a URL */
      }
    }
  }
  return null;
}

module.exports = { classifyEmail, scoreEmail, checkApplication, pollAll, findVerificationLink, MATCH_THRESHOLD };
