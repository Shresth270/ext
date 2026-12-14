// Something the workflow needs the user to do or decide: approve a
// registration, complete a CAPTCHA in the live browser, enter an OTP, confirm
// sensitive values, approve the final submission...
//
// The workflow creates one, moves to a waiting stage and stops. The user's
// response resolves it and resumes the workflow. Secrets the user sends (a
// password, an OTP) are used immediately and NEVER saved in `response`.
const mongoose = require('mongoose');
const { HUMAN_ACTION_TYPES, HUMAN_ACTION_STATUS, STAGES } = require('./enums');

const humanActionSchema = new mongoose.Schema(
  {
    application: { type: mongoose.Schema.Types.ObjectId, ref: 'Application', required: true, index: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, enum: HUMAN_ACTION_TYPES, required: true },
    status: { type: String, enum: HUMAN_ACTION_STATUS, default: 'PENDING', index: true },
    stage: { type: String, enum: STAGES, required: true }, // stage that created it
    title: { type: String, required: true },
    instructions: { type: String, required: true },
    // Non-secret context the UI needs (options to pick from, declaration
    // text, password rules, field lists, challenge type...).
    payload: { type: mongoose.Schema.Types.Mixed, default: {} },
    // Non-secret record of what the user decided (e.g. { approved: true }).
    response: { type: mongoose.Schema.Types.Mixed, default: null },
    failureMessage: { type: String, default: null },
    attempt: { type: Number, default: 1 },
    requiresLiveBrowser: { type: Boolean, default: false },
    expiresAt: { type: Date, default: null },
    resolvedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

humanActionSchema.index({ application: 1, status: 1, type: 1 });

module.exports = mongoose.model('HumanAction', humanActionSchema);
