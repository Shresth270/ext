// One detected form field (registration or application form) and what the
// engine decided about it. This is what powers the "Fields requiring your
// attention" panel: every blank field has a status and a reason.
//
// Separate collection (not embedded in Application) because a form can have
// 100+ fields that are updated one by one while the user works, and we query
// them by status.
const mongoose = require('mongoose');
const { FIELD_STATUS, FIELD_PHASE } = require('./enums');

const { Schema } = mongoose;

const applicationFieldSchema = new Schema(
  {
    application: { type: Schema.Types.ObjectId, ref: 'Application', required: true, index: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    phase: { type: String, enum: FIELD_PHASE, required: true },

    // What the detector saw on the page
    fieldId: { type: String, required: true }, // stable within one detection pass
    section: { type: String, default: 'General' },
    label: { type: String, required: true },
    instance: { type: Number, default: 0 }, // index within a repeatable section
    controlType: { type: String, required: true }, // text, email, select, radio, checkbox, file, date...
    required: { type: Boolean, default: null }, // null = unknown
    options: [{ label: String, value: String, _id: false }],
    locators: { type: Schema.Types.Mixed, default: [] }, // ordered locator strategies
    frameUrl: { type: String, default: null },
    hint: { type: String, default: null }, // help text shown with the field
    placeholder: { type: String, default: null }, // the portal's placeholder ("dd/mm/yyyy", "Enter NA if none")
    sectionNote: { type: String, default: null }, // instructions shown with the field's section
    maxLength: { type: Number, default: null },
    hiddenControl: { type: Boolean, default: false }, // real <select> hidden behind a styled dropdown
    optionsUnknown: { type: Boolean, default: false }, // custom dropdown: choices appear only when opened
    optionsProbed: { type: Boolean, default: false }, // …and were read by opening it
    freeText: { type: Boolean, default: false }, // custom dropdown that also accepts typed text
    accept: { type: String, default: null }, // file inputs

    // What the mapper decided
    profileKey: { type: String, default: null },
    confidence: { type: Number, default: 0 },
    proposedValue: { type: String, default: null }, // value we would enter
    // What the filler should do once allowed (e.g. after the user confirms a
    // sensitive value). Never contains a password.
    fillPlan: { type: Schema.Types.Mixed, default: null, select: false },
    value: { type: String, default: null }, // value actually read back from the page
    sensitive: { type: Boolean, default: false },
    requiresConfirmation: { type: Boolean, default: false },
    isDeclaration: { type: Boolean, default: false },
    declarationText: { type: String, default: null },
    group: { type: String, default: null }, // e.g. 'relatives', 'work', 'languages'

    status: { type: String, enum: FIELD_STATUS, required: true },
    reason: { type: String, default: null },
    validationMessage: { type: String, default: null },

    confirmedByUser: { type: Boolean, default: false },
    userProvided: { type: Boolean, default: false },
    skippedByUser: { type: Boolean, default: false },
    // A question the bot has not seen before: the user's answer (or "leave
    // blank") is saved to the bot's memory and reused next time.
    learnable: { type: Boolean, default: false },
    filledFromMemory: { type: Boolean, default: false },
    remembered: { type: Boolean, default: false }, // the user's answer is saved in the bot's memory
    lastValidatedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

applicationFieldSchema.index({ application: 1, phase: 1, status: 1 });
applicationFieldSchema.index({ application: 1, phase: 1, fieldId: 1 }, { unique: true });

applicationFieldSchema.set('toJSON', {
  transform(_doc, ret) {
    delete ret.__v;
    delete ret.locators;
    delete ret.fillPlan;
    // Password values are never stored, but belt and braces:
    if (ret.controlType === 'password') {
      ret.value = ret.value ? '••••••••' : null;
      ret.proposedValue = null;
    }
    return ret;
  },
});

module.exports = mongoose.model('ApplicationField', applicationFieldSchema);
