// A user's authorised Gmail connection (OAuth 2.0). We keep only the
// encrypted refresh token, the granted scopes and the address. No Gmail
// password ever reaches us.
const mongoose = require('mongoose');
const encryptedValueSchema = require('./encryptedValueSchema');

const emailConnectionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    provider: { type: String, enum: ['gmail'], default: 'gmail' },
    emailAddress: { type: String, lowercase: true, trim: true, default: null },
    scopes: [String],
    status: { type: String, enum: ['ACTIVE', 'REVOKED', 'ERROR'], default: 'ACTIVE' },
    encryptedRefreshToken: { type: encryptedValueSchema, select: false, default: null },
    connectedAt: { type: Date, default: Date.now },
    lastSyncAt: { type: Date, default: null },
    lastError: { type: String, default: null },
  },
  { timestamps: true }
);

emailConnectionSchema.set('toJSON', {
  transform(_doc, ret) {
    delete ret.encryptedRefreshToken;
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model('EmailConnection', emailConnectionSchema);
