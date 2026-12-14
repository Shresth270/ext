// Background jobs:
//  - every minute: expire overdue human-verification steps and close idle
//    browser sessions (both keep progress; the user can retry)
//  - every N minutes: look for confirmation emails for submitted applications
const env = require('../config/env');
const logger = require('../config/logger');
const sessionManager = require('../services/browser/sessionManager');
const handoff = require('../services/browser/humanHandoffService');
const status = require('../services/application/applicationStatusService');
const { pollAll } = require('../services/email/confirmationEmailService');
const { Application } = require('../models');

const timers = [];

// A live-browser step (CAPTCHA, OTP, sign-in) that nobody completed in time.
async function expireVerifications() {
  const expired = await handoff.expireOverdue();
  for (const action of expired) {
    const app = await Application.findById(action.application);
    if (!app || app.stage !== action.stage) continue;
    await status.recordError(app, 'HUMAN_ACTION_EXPIRED');
    // Keep resumeStage so "Retry verification" re-checks the same step.
    await status.setStage(app, 'VERIFICATION_EXPIRED', { previousOutcome: 'FAILED', resumeStage: app.resumeStage });
  }
  return expired.length;
}

async function tick() {
  try {
    await expireVerifications();
    await sessionManager.closeIdleSessions();
  } catch (err) {
    logger.error('Maintenance job failed', { err });
  }
}

async function emailTick() {
  try {
    const r = await pollAll();
    if (r.checked) logger.info('Confirmation email poll', r);
  } catch (err) {
    logger.error('Email poll failed', { err });
  }
}

function startJobs() {
  if (env.DISABLE_BACKGROUND_JOBS) return;
  timers.push(setInterval(tick, 60 * 1000));
  if (env.gmailConfigured) timers.push(setInterval(emailTick, env.EMAIL_POLL_INTERVAL_MINUTES * 60 * 1000));
  timers.forEach((t) => t.unref());
}

function stopJobs() {
  while (timers.length) clearInterval(timers.pop());
}

module.exports = { startJobs, stopJobs, expireVerifications, tick, emailTick };
