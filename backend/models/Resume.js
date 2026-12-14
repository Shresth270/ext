// Every uploaded document (resumes, cover letters, additional documents).
// The file itself lives on disk under UPLOAD_DIR/<userId>/<storedName>; only
// metadata is stored here. `storedName` is random so a user can never guess
// another user's file path.
const mongoose = require('mongoose');
const { DOCUMENT_CATEGORIES } = require('./enums');

const resumeSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    category: { type: String, enum: DOCUMENT_CATEGORIES, required: true },
    label: { type: String, trim: true, maxlength: 120, required: true }, // e.g. "Backend resume v3"
    originalName: { type: String, required: true, maxlength: 255 },
    storedName: { type: String, required: true },
    mimeType: { type: String, required: true },
    extension: { type: String, required: true },
    sizeBytes: { type: Number, required: true },
    sha256: { type: String, required: true },
    isDefault: { type: Boolean, default: false },
    // Plain text pulled out of PDF/DOCX resumes for analysis. Not sent to the
    // frontend in list responses.
    extractedText: { type: String, select: false, default: null },
  },
  { timestamps: true }
);

resumeSchema.index({ user: 1, category: 1, isDefault: 1 });

resumeSchema.set('toJSON', {
  transform(_doc, ret) {
    delete ret.storedName;
    delete ret.extractedText;
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model('Resume', resumeSchema);
