// Default behaviour for any career portal. Company adapters copy this object
// and override only what differs, so the generic engine stays the single
// implementation and adapters stay small configuration files.
module.exports = {
  key: 'generic',
  name: 'Generic career portal',

  // Is this adapter right for the page? The generic adapter is the fallback.
  matches() {
    return true;
  },

  // Expected date format when a text date field gives no hint. null = ask the user.
  dateFormat: null,

  // Return { key } to force a mapping, { skip: reason } to leave a field
  // alone, or null to let the dictionary decide.
  overrideKey() {
    return null;
  },

  // Buttons
  submitButton: /^(submit( application)?|apply( now)?|send application|finish|complete application)$/i,
  createAccountButton: /^(create (an )?account|register|sign up|create profile)$/i,
  signInButton: /^(sign in|log ?in|login)$/i,
  createAccountLink: /(create (an )?account|register( now)?|sign up|new user|don'?t have an account)/i,
  applyButton: /^(apply( now| for this job)?|start application|i'?m interested)$/i,
  // Leading [^a-z0-9]* allows icon glyphs such as "⊕ Add" or "🗑 Remove".
  addButtons: {
    work: /^[^a-z0-9]*add( another| more)?( work)?( experience| employment)?$/i,
    language: /^[^a-z0-9]*add( another| more)? language/i,
    aircraft: /^[^a-z0-9]*add( another| more)? aircraft/i,
    cadet: /^[^a-z0-9]*add( another| more)? (evaluation|attempt)/i,
    relatives: /^[^a-z0-9]*add( another| more)? relative/i,
  },
  removeButton: /^[^a-z0-9]*(remove|delete)( section| this| entry)?$/i,

  // Text that means the portal accepted the application
  confirmationText: [
    /thank you for (applying|your application|your interest)/i,
    /application (has been |was )?(successfully )?(submitted|received)/i,
    /successfully (submitted|applied)/i,
    /we have received your application/i,
    /your application (is|has been) (complete|submitted)/i,
  ],
  duplicateApplicationText: [/already applied/i, /already submitted (an|your) application/i, /duplicate application/i],
  accountExistsText: [
    /account (already )?exists/i,
    /already (registered|have an account)/i,
    /email (address )?is already (in use|registered|taken)/i,
    /(account|user|profile) with (this|that|the|your) email( address)? already exists/i,
  ],
  registrationSuccessText: [/account (has been |was )?(successfully )?created/i, /registration (was )?successful/i, /welcome[, ]/i],
  pendingApprovalText: [/pending (approval|review)/i, /will be (reviewed|activated) (shortly|by)/i],
  referencePattern: /(reference|application|confirmation|tracking)\s*(number|no\.?|id|#)\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{3,30})/i,
};
