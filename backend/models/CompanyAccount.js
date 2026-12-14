// One record per (user, portal host, login email). It tells the workflow
// whether an account already exists so it never registers twice.
//
// Passwords: stored ONLY when the user explicitly opts in, and then only as
// AES-256-GCM ciphertext (see services/security/credentialVault.js). The
// field is `select: false`, so normal queries never load it.
const mongoose = require('mongoose');
const { COMPANY_ACCOUNT_STATUS } = require('./enums');
const encryptedSchema = require('./encryptedValueSchema');

const companyAccountSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    portalHost: { type: String, required: true, lowercase: true, trim: true },
    companyName: { type: String, trim: true, default: null },
    loginEmail: { type: String, required: true, lowercase: true, trim: true },
    status: { type: String, enum: COMPANY_ACCOUNT_STATUS, default: 'UNKNOWN' },
    createdByApplication: { type: mongoose.Schema.Types.ObjectId, ref: 'Application', default: null },
    registrationSubmittedAt: { type: Date, default: null },
    verifiedAt: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
    profileVisibility: { type: String, default: null },
    marketingOptIns: {
      jobAlerts: { type: Boolean, default: false },
      careerUpdates: { type: Boolean, default: false },
    },
    termsAcceptedAt: { type: Date, default: null },
    credentialSaved: { type: Boolean, default: false },
    encryptedPassword: { type: encryptedSchema, select: false, default: null },
  },
  { timestamps: true }
);

companyAccountSchema.index({ user: 1, portalHost: 1, loginEmail: 1 }, { unique: true });

companyAccountSchema.set('toJSON', {
  transform(_doc, ret) {
    delete ret.encryptedPassword;
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model('CompanyAccount', companyAccountSchema);
