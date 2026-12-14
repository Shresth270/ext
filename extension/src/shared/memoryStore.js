// The bot's memory in the extension: answers you typed for questions your
// profile does not cover. Stored in chrome.storage.local as an array of
// entries in the same shape the website uses (LearnedAnswer), so the same
// matching code (backend/services/memory/memoryMatch.js) finds them.
const { labelKey, tokensOf, scopeFor } = require('../../../backend/services/memory/memoryMatch');
const { normalizeLabel } = require('../../../backend/utils/normalize');

// Questions whose answers are never kept: consent, passwords, one-time codes.
const CONSENT_RE = /\b(declar\w*|i agree|agree to|accept\w*|consent\w*|certif\w*|acknowledg\w*|terms|privacy|authori[sz]\w*|undertak\w*|attest\w*|signature)\b/i;
const SECRET_RE = /\b(password|passcode|otp|one[- ]time|captcha|verification code|security code|pin code for login|cvv|card number)\b/i;
const NOT_REMEMBERED_KEYS = new Set(['password', 'passwordConfirm', 'profileVisibility', 'jobAlertsOptIn', 'careerUpdatesOptIn', 'termsAcceptance', 'typedSignature']);
const MAX_VALUE = 5000;

function newId() {
  if (globalThis.crypto && globalThis.crypto.randomUUID) return globalThis.crypto.randomUUID();
  return `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function makeEntry({ label, sectionBase, profileKey, controlType, value, companyName, host }, now = new Date().toISOString()) {
  return {
    id: newId(),
    kind: 'FIELD',
    label: String(label).slice(0, 300),
    labelKey: labelKey(label),
    tokens: tokensOf(label),
    sectionKey: normalizeLabel(sectionBase || ''),
    profileKey: profileKey || null,
    controlType,
    value: String(value).slice(0, MAX_VALUE),
    skip: false,
    companyScope: scopeFor(label, companyName),
    sourceCompany: companyName || null,
    sourceHost: host || null,
    createdAt: now,
    updatedAt: now,
    lastUsedAt: null,
    timesUsed: 0,
  };
}

// The same question (same words, or the same profile question) in the same
// company scope replaces the older answer.
function sameQuestion(a, b) {
  if ((a.companyScope || null) !== (b.companyScope || null)) return false;
  if (a.profileKey && b.profileKey) return a.profileKey === b.profileKey;
  return a.labelKey === b.labelKey;
}

function upsertAll(memory, incoming, now = new Date().toISOString()) {
  const next = [...(memory || [])];
  let added = 0;
  let updated = 0;
  for (const raw of incoming || []) {
    const entry = makeEntry(raw, now);
    const i = next.findIndex((m) => m.kind === 'FIELD' && sameQuestion(m, entry));
    if (i >= 0) {
      if (next[i].value !== entry.value || next[i].label !== entry.label) updated += 1;
      next[i] = { ...next[i], ...entry, id: next[i].id, createdAt: next[i].createdAt, timesUsed: next[i].timesUsed || 0, lastUsedAt: next[i].lastUsedAt || null };
    } else {
      next.push(entry);
      added += 1;
    }
  }
  return { memory: next, added, updated };
}

function markUsed(memory, ids, now = new Date().toISOString()) {
  const used = new Set(ids || []);
  if (!used.size) return memory;
  return (memory || []).map((m) => (used.has(m.id) ? { ...m, timesUsed: (m.timesUsed || 0) + 1, lastUsedAt: now } : m));
}

// The website's mapper calls memory entries by `_id`.
function forMatching(memory) {
  return (memory || []).map((m) => ({ ...m, _id: m.id }));
}

function storable({ label, controlType, profileKey, isDeclaration, group }) {
  if (['password', 'file'].includes(controlType)) return false;
  if (isDeclaration || group) return false;
  if (profileKey && NOT_REMEMBERED_KEYS.has(profileKey)) return false;
  if (SECRET_RE.test(label || '')) return false;
  if (controlType === 'checkbox' && CONSENT_RE.test(label || '')) return false;
  return true;
}

module.exports = { makeEntry, upsertAll, markUsed, forMatching, storable, sameQuestion, CONSENT_RE, SECRET_RE, NOT_REMEMBERED_KEYS };
