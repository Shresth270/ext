const env = require('../config/env');
const gmail = require('../services/email/gmailOAuthService');
const { checkApplication } = require('../services/email/confirmationEmailService');
const { loadOwnedApplication } = require('../services/application/workflowContext');
const AppError = require('../utils/AppError');

async function getStatus(req, res) {
  res.json(await gmail.getStatus(req.user._id));
}

async function connect(req, res) {
  res.json({ authUrl: gmail.buildAuthUrl(req.user._id) });
}

// Google redirects the browser here; we then send the user back to Settings.
async function callback(req, res) {
  const back = new URL('/settings', env.CLIENT_ORIGIN);
  try {
    if (req.query.error) throw new Error('denied');
    await gmail.handleCallback({ code: String(req.query.code || ''), state: String(req.query.state || '') });
    back.searchParams.set('gmail', 'connected');
  } catch {
    back.searchParams.set('gmail', 'failed');
  }
  res.redirect(back.toString());
}

async function disconnect(req, res) {
  await gmail.disconnect(req.user._id);
  res.status(204).end();
}

async function checkNow(req, res) {
  const app = await loadOwnedApplication(req.user._id, req.params.id);
  if (!app.submitAttemptedAt) throw AppError.conflict('This application has not been submitted yet', 'NOT_SUBMITTED');
  const result = await checkApplication(app);
  res.json({ matched: Boolean(result && !result.uncertain), uncertain: Boolean(result?.uncertain) });
}

module.exports = { getStatus, connect, callback, disconnect, checkNow };
