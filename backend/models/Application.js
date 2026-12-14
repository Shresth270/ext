// One job application and the full state of its automation workflow.
// The workflow is resumable: everything needed to continue after a pause
// (or a server restart) is stored here, never only in memory.
const mongoose = require('mongoose');
const { STAGES, SUBMISSION_STATUS, EMAIL_STATUS, ACCOUNT_STATUS } = require('./enums');

const { Schema } = mongoose;

const stageEventSchema = new Schema(
  {
    stage: { type: String, enum: STAGES, required: true },
    at: { type: Date, default: Date.now },
    note: { type: String, default: null },
    outcome: { type: String, enum: ['ENTERED', 'COMPLETED', 'FAILED'], default: 'ENTERED' },
  },
  { _id: false }
);

const applicationSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    companyName: { type: String, trim: true, required: true, maxlength: 120 },
    jobTitle: { type: String, trim: true, required: true, maxlength: 200 },
    applicationUrl: { type: String, required: true, maxlength: 2048 },
    portalHost: { type: String, required: true, lowercase: true },
    adapterKey: { type: String, default: 'auto' }, // 'auto' | 'generic' | 'indigo'
    resolvedAdapter: { type: String, default: null },
    jobOpportunity: { type: Schema.Types.ObjectId, ref: 'JobOpportunity', default: null },

    resume: { type: Schema.Types.ObjectId, ref: 'Resume', default: null },
    coverLetter: { type: Schema.Types.ObjectId, ref: 'Resume', default: null },
    additionalDocuments: [{ type: Schema.Types.ObjectId, ref: 'Resume' }],

    stage: { type: String, enum: STAGES, default: 'APPLICATION_CREATED', index: true },
    // Where to continue once the current human action is resolved.
    resumeStage: { type: String, enum: [...STAGES, null], default: null },
    stageHistory: [stageEventSchema],
    running: { type: Boolean, default: false }, // a workflow run is in progress
    cancelled: { type: Boolean, default: false },

    accountStatus: { type: String, enum: [...ACCOUNT_STATUS, null], default: null },
    // The user's answer to "do you have relatives working at this company?"
    // Asked per application; NA is only written after an explicit "No".
    relativesDecision: {
      type: new Schema(
        {
          hasRelative: { type: Boolean, required: true },
          relatives: [{ companyName: String, name: String, relationship: String, otherRelationship: String, designation: String, _id: false }],
          decidedAt: { type: Date, default: Date.now },
        },
        { _id: false }
      ),
      default: null,
    },
    accountVerified: { type: Boolean, default: false },
    companyAccount: { type: Schema.Types.ObjectId, ref: 'CompanyAccount', default: null },

    // Counts are recomputed from ApplicationField documents after every
    // detection/fill/validation pass. They are never estimated.
    counts: {
      detected: { type: Number, default: 0 },
      filled: { type: Number, default: 0 },
      blank: { type: Number, default: 0 },
      requiredNeedingInput: { type: Number, default: 0 },
      optionalBlank: { type: Number, default: 0 },
      needsConfirmation: { type: Number, default: 0 },
      needsAttention: { type: Number, default: 0 },
      manualActions: { type: Number, default: 0 },
    },

    submissionStatus: { type: String, enum: SUBMISSION_STATUS, default: 'NOT_SUBMITTED' },
    // Set BEFORE the submit button is pressed. If it is set, the workflow will
    // never press submit again automatically (duplicate prevention).
    submitAttemptedAt: { type: Date, default: null },
    submittedAt: { type: Date, default: null },
    submitIdempotencyKey: { type: String, default: null },
    portalReference: { type: String, default: null },
    portalConfirmationText: { type: String, default: null, maxlength: 500 },
    // Audit snapshot of what was submitted. Sensitive values are masked.
    submittedSnapshot: [
      {
        section: String,
        label: String,
        value: String,
        _id: false,
      },
    ],

    emailStatus: { type: String, enum: EMAIL_STATUS, default: 'NOT_STARTED' },
    emailTrackingStartedAt: { type: Date, default: null },
    confirmationEmail: {
      messageId: { type: String, default: null },
      from: { type: String, default: null },
      subject: { type: String, default: null },
      receivedAt: { type: Date, default: null },
      matchScore: { type: Number, default: null },
      matchReasons: [String],
    },

    attempts: {
      verification: { type: Number, default: 0 },
      login: { type: Number, default: 0 },
      autoVerify: { type: Number, default: 0 }, // codes / links read from Gmail
    },
    // Autopilot bookkeeping
    autoCreateTried: { type: Boolean, default: false }, // sign-in failed once, so we registered
    autoLoginTried: { type: Boolean, default: false }, // the default portal password was tried
    autopilotLog: [{ at: { type: Date, default: Date.now }, message: String, _id: false }],
    lastError: {
      code: { type: String, default: null },
      message: { type: String, default: null },
      at: { type: Date, default: null },
    },
  },
  { timestamps: true }
);

applicationSchema.index({ user: 1, createdAt: -1 });
applicationSchema.index({ stage: 1, emailStatus: 1 });

applicationSchema.set('toJSON', {
  transform(_doc, ret) {
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model('Application', applicationSchema);
