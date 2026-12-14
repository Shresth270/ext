// Helpers shared by the workflow runner and the user-action handlers:
// loading everything a step needs, choosing documents, and saving detected
// fields while keeping the user's earlier decisions.
const { Application, ApplicationField, Resume, User, EmailConnection } = require('../../models');
const { getProfile } = require('../profile/profileService');
const { getAdapter } = require('../browser/adapters');
const { filePathFor } = require('../documents/documentService');
const { documentsContext } = require('../browser/fieldMapper');
const AppError = require('../../utils/AppError');
const { loadMemory } = require('../memory/learnedAnswerService');
const { loginEmailFor } = require('../autopilot/autopilotService');

async function loadOwnedApplication(userId, applicationId) {
  const app = await Application.findOne({ _id: applicationId, user: userId });
  if (!app) throw AppError.notFound('Application');
  return app;
}

async function loadContext(app) {
  const [profile, user, memory] = await Promise.all([getProfile(app.user), User.findById(app.user).select('+portalPasswordEncrypted'), loadMemory(app.user)]);
  const a = user.autopilot || {};
  const portalEmail = loginEmailFor(user, profile);
  return {
    app,
    user,
    profile: profile.toObject(),
    memory,
    // What the user allowed the bot to do on its own (Settings → Autopilot).
    autopilot: {
      fillSensitive: a.fillSensitive !== false,
      authorizeSubmission: Boolean(a.authorizeSubmission && a.authorizedAt),
      portalEmail,
      portalEmailChosen: Boolean(a.portalEmail),
      hasPortalPassword: Boolean(user.portalPasswordEncrypted),
      defaultVisibility: a.defaultVisibility || null,
    },
    adapter: getAdapter(app.resolvedAdapter || (app.adapterKey !== 'auto' ? app.adapterKey : 'generic')),
    inspection: null,
    applyClicks: 0,
    passes: 0,
  };
}

// The resume chosen for this application, or the user's default resume.
async function selectedDocuments(app) {
  const userId = app.user;
  let resume = app.resume ? await Resume.findOne({ _id: app.resume, user: userId }) : null;
  if (!resume) resume = await Resume.findOne({ user: userId, category: 'RESUME', isDefault: true });
  const coverLetter = app.coverLetter ? await Resume.findOne({ _id: app.coverLetter, user: userId }) : null;
  const additional = app.additionalDocuments?.length ? await Resume.find({ _id: { $in: app.additionalDocuments }, user: userId }) : [];
  return documentsContext(app, { resume, coverLetter, additional }, filePathFor);
}

async function gmailConnected(userId) {
  return Boolean(await EmailConnection.exists({ user: userId, status: 'ACTIVE' }));
}

function plainField(f) {
  return {
    fieldId: f.fieldId,
    section: f.section,
    sectionBase: f.sectionBase,
    label: f.label,
    instance: f.instance,
    controlType: f.controlType,
    required: f.required,
    options: f.options || [],
    locators: f.locators || [],
    frameUrl: f.frameUrl || null,
    hint: f.hint || null,
    placeholder: f.placeholder || null,
    sectionNote: f.sectionNote || null,
    maxLength: f.maxLength || null,
    hiddenControl: Boolean(f.hiddenControl),
    optionsUnknown: Boolean(f.optionsUnknown),
    optionsProbed: Boolean(f.optionsProbed),
    freeText: Boolean(f.freeText),
    accept: f.accept || null,
    value: f.value ?? null,
  };
}

/**
 * Save detected fields for a phase. Existing documents (same fieldId) keep
 * the user's decisions (typed values, confirmations, skips); their locators
 * are refreshed because the page was re-read.
 * Returns a Map fieldId -> ApplicationField document.
 */
async function upsertDetectedFields(app, phase, detectedFields) {
  const existing = await ApplicationField.find({ application: app._id, phase }).select('+fillPlan');
  const byId = new Map(existing.map((d) => [d.fieldId, d]));
  const result = new Map();
  for (const f of detectedFields) {
    const p = plainField(f);
    let doc = byId.get(p.fieldId);
    if (!doc) {
      doc = new ApplicationField({
        application: app._id,
        user: app.user,
        phase,
        ...p,
        status: 'NEEDS_USER_INPUT',
        reason: 'Not mapped yet',
      });
    } else {
      // Choices read by opening a custom dropdown are kept: the page does not
      // list them again until it is opened.
      const keepProbed = doc.optionsProbed && p.options.length === 0 && p.controlType === doc.controlType;
      Object.assign(doc, {
        section: p.section,
        label: p.label,
        instance: p.instance,
        controlType: p.controlType,
        required: p.required,
        options: keepProbed ? doc.options : p.options,
        optionsProbed: keepProbed || p.optionsProbed,
        optionsUnknown: keepProbed ? false : p.optionsUnknown,
        locators: p.locators,
        frameUrl: p.frameUrl,
        hint: p.hint,
        placeholder: p.placeholder,
        sectionNote: p.sectionNote,
        maxLength: p.maxLength,
        hiddenControl: p.hiddenControl,
        freeText: p.freeText,
        accept: p.accept,
      });
      if (!doc.userProvided && doc.status !== 'FILLED') doc.value = p.value;
    }
    await doc.save();
    result.set(p.fieldId, doc);
  }
  return result;
}

// Make a fill instruction from what the user typed in our UI.
function fillFromUserValue(field, value) {
  const ct = field.controlType;
  if (ct === 'checkbox') return { kind: 'check', checked: value === true || value === 'true' };
  if (['select', 'radio', 'combobox'].includes(ct) && field.options?.length) {
    const option = field.options.find((o) => o.label === value || o.value === value);
    if (option) return { kind: 'option', option };
    // Some portal dropdowns also accept typed text.
    if (ct === 'combobox' && field.freeText && typeof value === 'string' && value.trim()) return { kind: 'combobox', text: value.trim() };
    throw AppError.badRequest(`"${value}" is not one of the options for ${field.label}`);
  }
  if (ct === 'combobox' && typeof value === 'string' && value.trim()) return { kind: 'combobox', text: value.trim() };
  if (ct === 'multiselect') {
    const values = Array.isArray(value) ? value : String(value).split(',').map((s) => s.trim());
    const options = values.map((v) => field.options.find((o) => o.label === v || o.value === v));
    if (options.some((o) => !o)) throw AppError.badRequest('Some values are not available options');
    return { kind: 'options', options };
  }
  if (ct === 'password') throw AppError.badRequest('Passwords are set during registration approval');
  if (ct === 'file') throw AppError.badRequest('Choose a document instead of typing a value');
  if (typeof value !== 'string') throw AppError.badRequest('Enter text for this field');
  return { kind: 'text', text: value };
}

async function freshApp(app) {
  return Application.findById(app._id);
}

module.exports = { loadOwnedApplication, loadContext, selectedDocuments, gmailConnected, upsertDetectedFields, fillFromUserValue, freshApp, plainField };
