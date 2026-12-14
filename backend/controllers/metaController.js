// Vocabulary the frontend needs (stage names, statuses), so both sides agree.
const enums = require('../models/enums');
const env = require('../config/env');
const llm = require('../services/ai/llmClient');

function meta(_req, res) {
  res.json({
    stages: enums.STAGES,
    waitingStages: enums.WAITING_STAGES,
    terminalStages: enums.TERMINAL_STAGES,
    fieldStatuses: enums.FIELD_STATUS,
    submissionStatuses: enums.SUBMISSION_STATUS,
    emailStatuses: enums.EMAIL_STATUS,
    features: { gmail: env.gmailConfigured, ai: llm.providerName() },
    // Visible Chrome: each application opens as a tab in the bot's Chrome window.
    browser: { visible: !env.BROWSER_HEADLESS, tabs: env.BROWSER_WINDOW_MODE === 'tabs', name: require('../services/browser/browserManager').browserName() },
  });
}

module.exports = { meta };
