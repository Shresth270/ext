// Database record of a live (in-memory) Playwright browser context. The real
// browser objects live in services/browser/sessionManager.js; this record lets
// the dashboard show session state and lets startup code mark sessions that
// were lost in a restart.
const mongoose = require('mongoose');

const browserSessionSchema = new mongoose.Schema(
  {
    application: { type: mongoose.Schema.Types.ObjectId, ref: 'Application', required: true, index: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    status: { type: String, enum: ['ACTIVE', 'CLOSED', 'LOST'], default: 'ACTIVE' },
    startedAt: { type: Date, default: Date.now },
    lastActivityAt: { type: Date, default: Date.now },
    closedAt: { type: Date, default: null },
    closeReason: { type: String, default: null },
    // origin + path only; query strings can carry tokens.
    currentUrl: { type: String, default: null },
    handoffViewers: { type: Number, default: 0 },
  },
  { timestamps: true }
);

module.exports = mongoose.model('BrowserSession', browserSessionSchema);
