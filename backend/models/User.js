const mongoose = require('mongoose');
const encryptedValueSchema = require('./encryptedValueSchema');

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
    // bcrypt hash of the Job Maxxxing password. Never selected by default and
    // never reused as a company-portal password.
    passwordHash: { type: String, required: true, select: false },
    // Incremented on "log out everywhere" so older JWTs stop working.
    tokenVersion: { type: Number, default: 0 },
    settings: {
      defaultResume: { type: mongoose.Schema.Types.ObjectId, ref: 'Resume', default: null },
      // Kept for older clients; autopilot now opens verification links itself.
      emailVerificationAssist: { type: Boolean, default: false },
      notifyOnHumanAction: { type: Boolean, default: true },
      keepBrowserOpenAfterSubmit: { type: Boolean, default: false },
    },

    // Autopilot: what the bot may do on its own. The aim is that, once this
    // is set up, the user only has to solve CAPTCHAs.
    autopilot: {
      // Fill date of birth, gender, disability, Aadhaar name... straight from
      // the profile without asking each time.
      fillSensitive: { type: Boolean, default: true },
      // One-time standing consent: accept portal terms / privacy statements,
      // sign application declarations and submit applications on my behalf.
      authorizeSubmission: { type: Boolean, default: false },
      authorizedAt: { type: Date, default: null },
      // The email used to create / sign in to company career-portal accounts.
      portalEmail: { type: String, lowercase: true, trim: true, default: null },
      // Preferred "who can see my profile" choice on registration forms; null
      // = the most private option the portal offers.
      defaultVisibility: { type: String, trim: true, default: null },
    },
    // Password for portal accounts, AES-256-GCM encrypted (see credentialVault).
    portalPasswordEncrypted: { type: encryptedValueSchema, select: false, default: null },
  },
  { timestamps: true }
);

userSchema.set('toJSON', {
  transform(_doc, ret) {
    delete ret.passwordHash;
    delete ret.portalPasswordEncrypted;
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model('User', userSchema);
