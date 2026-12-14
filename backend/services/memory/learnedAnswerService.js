// The bot's memory of answers the user gave for fields the profile does not
// cover. Pure matching helpers (`findMatch`) are separated from DB access so
// the field mapper can use them without a database.
const { LearnedAnswer, ApplicationField } = require('../../models');
const { normalizeLabel, normalizeOption } = require('../../utils/normalize');

const { MATCH_THRESHOLD, tokensOf, labelKey, scopeFor, findMatch, findRelatives } = require('./memoryMatch');

async function loadMemory(userId) {
  return LearnedAnswer.find({ user: userId }).lean();
}

async function remember(userId, field, value, { companyName, skip = false } = {}) {
  if (!field || field.controlType === 'password') return null;
  const scope = scopeFor(field.label, companyName);
  const doc = {
    user: userId,
    kind: 'FIELD',
    label: String(field.label).slice(0, 300),
    labelKey: labelKey(field.label),
    tokens: tokensOf(field.label),
    sectionKey: normalizeLabel(field.sectionBase || field.section || ''),
    profileKey: field.profileKey || null,
    controlType: field.controlType,
    value: skip ? null : value,
    skip,
    companyScope: scope,
    sourceCompany: companyName || null,
  };
  return LearnedAnswer.findOneAndUpdate({ user: userId, kind: 'FIELD', labelKey: doc.labelKey, companyScope: scope }, { $set: doc }, { upsert: true, new: true });
}

async function rememberRelatives(userId, companyName, decision) {
  const scope = normalizeOption(companyName || '');
  return LearnedAnswer.findOneAndUpdate(
    { user: userId, kind: 'RELATIVES', labelKey: 'relatives', companyScope: scope },
    { $set: { user: userId, kind: 'RELATIVES', label: `Relatives working at ${companyName}`, labelKey: 'relatives', tokens: [], value: decision, companyScope: scope, sourceCompany: companyName } },
    { upsert: true, new: true }
  );
}

async function markUsed(ids) {
  if (!ids.length) return;
  await LearnedAnswer.updateMany({ _id: { $in: ids } }, { $inc: { timesUsed: 1 }, $set: { lastUsedAt: new Date() } });
}

async function list(userId) {
  return LearnedAnswer.find({ user: userId }).sort({ updatedAt: -1 }).limit(500);
}

async function update(userId, id, { value, skip }) {
  const set = {};
  if (value !== undefined) set.value = value;
  if (skip !== undefined) set.skip = skip;
  if (skip) set.value = null;
  return LearnedAnswer.findOneAndUpdate({ _id: id, user: userId }, { $set: set }, { new: true });
}

async function remove(userId, id) {
  const r = await LearnedAnswer.deleteOne({ _id: id, user: userId });
  return r.deletedCount;
}

function valueForMemory(f) {
  if (f.controlType === 'checkbox') return f.value === 'true';
  return f.value === null || f.value === undefined ? null : String(f.value).slice(0, 5000);
}

// Never kept in memory: account choices made per portal (password, profile
// visibility, marketing opt-ins, terms).
const NOT_REMEMBERED_KEYS = ['password', 'passwordConfirm', 'profileVisibility', 'jobAlertsOptIn', 'careerUpdatesOptIn', 'termsAcceptance'];

/**
 * Save every answer the user gave — a value typed in our UI or directly in the
 * live browser, or "leave blank" — so the bot answers the same or a similar
 * question by itself next time. Each answer is saved once (again if it
 * changes). Not saved: files, passwords, declarations (signed per
 * application), the relatives answer (saved per company separately) and
 * per-portal account choices.
 */
async function learnFromFields(app) {
  const fields = await ApplicationField.find({
    application: app._id,
    remembered: { $ne: true },
    controlType: { $nin: ['file', 'password'] },
    isDeclaration: { $ne: true },
    group: { $ne: 'relatives' },
    profileKey: { $nin: NOT_REMEMBERED_KEYS },
    $or: [{ status: 'FILLED', userProvided: true }, { skippedByUser: true }],
  });
  for (const f of fields) {
    const v = valueForMemory(f);
    if (!f.skippedByUser && (v === null || v === '')) continue;
    await remember(app.user, f, v, { companyName: app.companyName, skip: Boolean(f.skippedByUser) });
    f.remembered = true;
    await f.save();
  }
  return fields.length;
}

module.exports = { learnFromFields, findMatch, findRelatives, loadMemory, remember, rememberRelatives, markUsed, list, update, remove, labelKey, tokensOf, scopeFor, MATCH_THRESHOLD };
