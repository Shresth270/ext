// The bot's memory: answers the user gave for form fields the profile does
// not cover ("Why do you want to join us?", "Do you hold a passport?", a
// relatives answer for one company...). Next time a similar field appears,
// the bot fills it on its own — required or optional.
//
// `skip: true` remembers "leave this blank" so the user is not asked again.
// `companyScope` limits an answer to one company when the question names it
// (an answer to "Why IndiGo?" must never be reused for another airline).
const mongoose = require('mongoose');

const learnedAnswerSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    kind: { type: String, enum: ['FIELD', 'RELATIVES'], default: 'FIELD' },
    label: { type: String, required: true, maxlength: 300 }, // as last seen
    labelKey: { type: String, required: true }, // normalised label
    tokens: [String], // significant words, for similarity
    sectionKey: { type: String, default: null },
    profileKey: { type: String, default: null }, // dictionary key, if any
    controlType: { type: String, default: null },
    value: { type: mongoose.Schema.Types.Mixed, default: null },
    skip: { type: Boolean, default: false },
    companyScope: { type: String, default: null },
    sourceCompany: { type: String, default: null },
    timesUsed: { type: Number, default: 0 },
    lastUsedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

learnedAnswerSchema.index({ user: 1, kind: 1, labelKey: 1, companyScope: 1 }, { unique: true });

learnedAnswerSchema.set('toJSON', {
  transform(_doc, ret) {
    delete ret.__v;
    delete ret.tokens;
    return ret;
  },
});

module.exports = mongoose.model('LearnedAnswer', learnedAnswerSchema);
