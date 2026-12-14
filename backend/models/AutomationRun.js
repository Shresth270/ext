// One continuous execution of the workflow (start, or resume after a pause).
// Gives an audit trail of what ran, in which order, how long it took and why
// it stopped.
const mongoose = require('mongoose');
const { STAGES } = require('./enums');

const automationRunSchema = new mongoose.Schema(
  {
    application: { type: mongoose.Schema.Types.ObjectId, ref: 'Application', required: true, index: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    trigger: { type: String, enum: ['START', 'RESUME', 'RETRY', 'RECHECK'], required: true },
    fromStage: { type: String, enum: STAGES },
    toStage: { type: String, enum: STAGES, default: null },
    startedAt: { type: Date, default: Date.now },
    endedAt: { type: Date, default: null },
    stopReason: { type: String, enum: ['WAITING_FOR_USER', 'COMPLETED', 'FAILED', 'BLOCKED', 'CANCELLED', null], default: null },
    errorCode: { type: String, default: null },
    steps: [
      {
        stage: { type: String, enum: STAGES },
        startedAt: Date,
        durationMs: Number,
        result: String,
        _id: false,
      },
    ],
  },
  { timestamps: true }
);

module.exports = mongoose.model('AutomationRun', automationRunSchema);
