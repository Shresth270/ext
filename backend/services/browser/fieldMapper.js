// The universal field-mapping engine. For every detected field it decides:
//   which profile value it means (or that it is unknown / ambiguous)
//   what exactly to enter (formatted for that control)
//   whether it may be filled automatically or needs the user
// and records the reason in plain language.
//
// It is a pure function of (fields, profile, context): no browser, no DB,
// which makes it easy to unit-test thoroughly.
const { DICTIONARY } = require('./fieldDictionary');
const { resolve } = require('./profileResolvers');
const { matchOption } = require('./optionMatcher');
const { findMatch } = require('../memory/memoryMatch');
const { normalizeLabel, digitsOnly } = require('../../utils/normalize');
const { detectDateFormat, formatDate } = require('../../utils/dates');

const CONFIDENCE_THRESHOLD = 0.75;
const SUPPORTED_CONTROLS = new Set(['text', 'email', 'tel', 'number', 'url', 'textarea', 'select', 'multiselect', 'radio', 'checkbox', 'file', 'date', 'date-text', 'month', 'password', 'combobox']);
const SALUTATION_OPTION = /^(mr|ms|mrs|miss|dr|mx|prof|shri|smt)\.?$/i;
const NA_INSTRUCTION = /\b(n\/?a|not applicable)\b/i;

function splitCamel(s) {
  return String(s || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.[\]]+/g, ' ');
}

function isAnchored(re) {
  return re.source.startsWith('^') && re.source.endsWith('$');
}

// Returns candidates sorted by score: [{ entry, score }]
function findCandidates(field, phase) {
  const label = normalizeLabel(field.label);
  const section = normalizeLabel(field.sectionBase || field.section || '');
  const alt = normalizeLabel(splitCamel(field.name || field.htmlId || ''));
  const out = [];
  for (const entry of DICTIONARY) {
    if (entry.phase && entry.phase !== phase) continue;
    if (entry.types && !entry.types.includes(field.controlType)) continue;
    if (entry.sections && !entry.sections.test(section)) continue;
    if (entry.notSections && entry.notSections.test(section)) continue;
    if (entry.exclude && entry.exclude.some((re) => re.test(label))) continue;
    let score = 0;
    for (const re of entry.patterns) if (re.test(label)) score = Math.max(score, isAnchored(re) ? 0.95 : 0.85);
    if (score === 0 && alt && alt !== label && !(entry.exclude && entry.exclude.some((re) => re.test(alt)))) {
      for (const re of entry.patterns) if (re.test(alt)) score = Math.max(score, 0.78);
    }
    if (score === 0) continue;
    if (entry.sections) score += 0.03; // context-specific entries win over generic ones
    if (entry.key === 'salutation' && label === 'title' && !(field.options || []).some((o) => SALUTATION_OPTION.test(String(o.label).trim()))) continue;
    out.push({ entry, score: Math.min(score, 1) });
  }
  return out.sort((a, b) => b.score - a.score);
}

function pickEntry(field, phase, adapter) {
  const override = adapter && adapter.overrideKey ? adapter.overrideKey(field, phase) : null;
  if (override && override.skip) return { skip: override.skip };
  if (override && override.key) {
    const entry = DICTIONARY.find((e) => e.key === override.key) || { key: override.key, patterns: [] };
    return { entry, score: 0.99 };
  }
  const candidates = findCandidates(field, phase);
  if (candidates.length === 0) return { none: true };
  const [top, second] = candidates;
  if (second && second.entry.key !== top.entry.key && top.score - second.score < 0.05) {
    return { ambiguous: [top.entry.key, second.entry.key], score: top.score };
  }
  if (top.score < CONFIDENCE_THRESHOLD) return { none: true };
  return { entry: top.entry, score: top.score };
}

function yesNoLabel(v) {
  return v ? 'Yes' : 'No';
}

function base(field) {
  return {
    fieldId: field.fieldId,
    profileKey: null,
    confidence: 0,
    status: null,
    reason: null,
    proposedValue: null,
    sensitive: false,
    requiresConfirmation: false,
    isDeclaration: false,
    declarationText: null,
    group: null,
    plan: 'NONE', // FILL | CONFIRM | DECIDE | NONE
    fill: null, // what the filler should do
  };
}

function blankStatus(field, reason) {
  if (field.required === false) return { status: 'OPTIONAL_NOT_FILLED', reason };
  return { status: 'NEEDS_USER_INPUT', reason: field.required === null ? `${reason} (the form does not say whether this is required)` : reason };
}

// Converts a resolved profile value into a concrete action for this control.
function formatForControl(field, resolved, ctx) {
  const ct = field.controlType;
  const { value, valueKind, optionKind } = resolved;

  if (valueKind === 'file') {
    if (ct !== 'file') return { error: 'Expected a file upload field' };
    const doc = value;
    if (field.accept) {
      const accepted = field.accept.toLowerCase().split(',').map((s) => s.trim());
      const ok = accepted.some((a) => a === doc.extension || (a.endsWith('/*') && doc.mimeType.startsWith(a.slice(0, -1))) || a === doc.mimeType);
      if (!ok) return { error: `The portal accepts ${field.accept}; the selected document is ${doc.extension}` };
    }
    return { fill: { kind: 'file', documentId: String(doc._id), filePath: doc.filePath, name: doc.originalName }, display: `${doc.label} (${doc.originalName})` };
  }

  if (valueKind === 'date') {
    const format = ct === 'date' ? 'yyyy-MM-dd' : detectDateFormat({ inputType: ct, placeholder: field.placeholder, hint: field.hint, pattern: field.pattern }) || ctx.adapter?.dateFormat || null;
    if (!format) return { needsConfirmation: 'The form does not show which date format it expects', fill: null, display: value };
    if (['select', 'radio'].includes(ct)) return { error: 'Date dropdowns are not supported automatically' };
    const formatted = formatDate(value, format);
    return { fill: { kind: 'text', text: formatted }, display: formatted };
  }

  if (valueKind === 'yesno' || valueKind === 'bool') {
    if (ct === 'checkbox') return { fill: { kind: 'check', checked: Boolean(value) }, display: value ? 'Checked' : 'Unchecked' };
    if (['select', 'radio', 'combobox'].includes(ct)) {
      const m = matchOption(value, field.options, 'yesno');
      if (!m.option) return { error: `Could not identify the ${yesNoLabel(value)} option` };
      return { fill: { kind: 'option', option: m.option }, display: m.option.label };
    }
    return { fill: { kind: 'text', text: yesNoLabel(value) }, display: yesNoLabel(value) };
  }

  if (valueKind === 'number') {
    if (['select', 'radio', 'combobox'].includes(ct)) {
      const m = matchOption(value, field.options, optionKind === 'notice' ? 'notice' : 'generic');
      if (!m.option) return { error: m.reason || 'Could not identify option' };
      return { fill: { kind: 'option', option: m.option }, display: m.option.label };
    }
    let text = String(value);
    if (optionKind === 'notice' && ct !== 'number') text = `${value} days`;
    return { fill: { kind: 'text', text }, display: text };
  }

  // text
  let text = String(value);
  if (field.profileKey === 'phone') {
    text = digitsOnly(text);
    const wantsPlus = /\+/.test(`${field.placeholder || ''} ${field.hint || ''}`);
    if (!ctx.hasSeparateCallingCode && wantsPlus && ctx.callingCode) text = `${ctx.callingCode}${text}`;
  }
  if (field.profileKey === 'phoneCountryCode' && !['select', 'radio', 'combobox'].includes(ct)) {
    text = `+${digitsOnly(text)}`;
  }
  if (['select', 'radio', 'combobox'].includes(ct) && field.options && field.options.length) {
    const m = matchOption(text, field.options, optionKind || 'generic');
    if (!m.option) return { error: m.reason || 'Could not identify option' };
    return { fill: { kind: 'option', option: m.option }, display: m.option.label };
  }
  if (ct === 'combobox') return { fill: { kind: 'combobox', text }, display: text };
  if (ct === 'multiselect') {
    const wanted = text.split(',').map((s) => s.trim()).filter(Boolean);
    const picks = wanted.map((w) => matchOption(w, field.options, 'generic').option);
    if (picks.some((p) => !p)) return { error: 'Some values have no matching option' };
    return { fill: { kind: 'options', options: picks }, display: picks.map((p) => p.label).join(', ') };
  }
  if (field.maxLength && text.length > field.maxLength) return { error: `Your profile value is longer than this field allows (${field.maxLength} characters)` };
  return { fill: { kind: 'text', text }, display: text };
}

// Fill from the bot's memory (answers the user gave before), or null.
function fromMemory(field, out, ctx, profileKey) {
  if (!ctx.memory || !ctx.memory.length || field.controlType === 'file' || field.controlType === 'password') return null;
  const m = findMatch(ctx.memory, field, { companyName: ctx.companyName, profileKey });
  if (!m) return null;
  if (m.skip) {
    if (field.required === true) return null; // a required field cannot stay blank: ask again
    return { ...out, status: 'OPTIONAL_NOT_FILLED', reason: 'You chose to leave this blank before', memoryId: m._id, fromMemory: true };
  }
  const v = m.value;
  if (v === null || v === undefined || v === '') return null;
  const ct = field.controlType;
  let fill;
  let display;
  if (ct === 'checkbox') {
    const checked = v === true || v === 'true';
    fill = { kind: 'check', checked };
    display = checked ? 'Ticked' : 'Not ticked';
  } else if (['select', 'radio', 'combobox'].includes(ct) && field.options?.length) {
    const hit = matchOption(String(v), field.options, 'generic');
    if (!hit.option) return null; // the remembered answer is not one of these options
    fill = { kind: 'option', option: hit.option };
    display = hit.option.label;
  } else if (ct === 'multiselect') {
    const picks = String(v).split(',').map((x) => matchOption(x.trim(), field.options || [], 'generic').option);
    if (picks.some((x) => !x)) return null;
    fill = { kind: 'options', options: picks };
    display = picks.map((x) => x.label).join(', ');
  } else {
    if (field.maxLength && String(v).length > field.maxLength) return null;
    fill = ct === 'combobox' ? { kind: 'combobox', text: String(v) } : { kind: 'text', text: String(v) };
    display = String(v);
  }
  return { ...out, status: null, plan: 'FILL', fill, proposedValue: display, reason: 'Filled from your earlier answer', memoryId: m._id, fromMemory: true };
}

// A question the bot cannot answer yet: ask once, remember the answer.
function askAndLearn(field, out, reason) {
  const optional = field.required === false;
  return {
    ...out,
    status: 'NEEDS_USER_INPUT',
    learnable: true,
    reason: `${reason} Answer it once${optional ? ' (or leave it blank)' : ''} and the bot will remember it for next time.`,
  };
}

/**
 * Map one field.
 * ctx: { phase, adapter, instance, documents, relativesDecision, sectionNotes,
 *        accountEmail, hasSeparateCallingCode, callingCode,
 *        memory (learned answers), companyName,
 *        autopilot: { fillSensitive, authorizeSubmission } }
 * Without `autopilot`, the engine is conservative: sensitive values and
 * declarations wait for confirmation.
 */
function mapField(field, profile, ctx) {
  const out = base(field);
  if (field.disabled) {
    return { ...out, status: 'OPTIONAL_NOT_FILLED', reason: 'The field is read-only on the portal' };
  }
  if (!SUPPORTED_CONTROLS.has(field.controlType)) {
    return { ...out, status: 'UNSUPPORTED_FIELD', reason: `This kind of control (${field.controlType}) cannot be filled automatically — fill it in the live browser` };
  }

  const pick = pickEntry(field, ctx.phase, ctx.adapter);
  const learning = Boolean(ctx.memory);
  if (pick.skip) return { ...out, ...blankStatus(field, pick.skip) };
  if (pick.none) {
    if (learning) {
      const remembered = fromMemory(field, out, ctx, null);
      if (remembered) return remembered;
      // Optional extras on a registration form are left blank; on the
      // application every new question is asked once.
      if (ctx.phase === 'REGISTRATION' && field.required === false) return { ...out, ...blankStatus(field, 'Unrecognised field — no matching profile data') };
      return askAndLearn(field, out, 'New question — not in your profile.');
    }
    return { ...out, ...blankStatus(field, 'Unrecognised field — no matching profile data') };
  }
  if (pick.ambiguous) {
    const remembered = learning ? fromMemory(field, out, ctx, null) : null;
    if (remembered) return remembered;
    const amb = { ...out, status: 'AMBIGUOUS_MAPPING', confidence: pick.score, reason: `Could mean ${pick.ambiguous.join(' or ')}; not filled to avoid a wrong value` };
    return learning ? { ...amb, learnable: true } : amb;
  }

  const { entry, score } = pick;
  out.profileKey = entry.key;
  out.confidence = score;
  out.group = entry.group || null;
  out.sensitive = Boolean(entry.sensitive);
  out.isDeclaration = Boolean(entry.declaration) || entry.key === 'termsAcceptance';

  const notes = (ctx.sectionNotes && (ctx.sectionNotes[field.section] || ctx.sectionNotes[field.sectionBase])) || [];
  const resolved = resolve(entry.key, profile, {
    ...ctx,
    instance: field.instance || 0,
    controlType: field.controlType,
    sectionSaysNA: notes.some((n) => NA_INSTRUCTION.test(n)),
  });

  // Registration secrets and choices are handled by the approval step.
  if (resolved.valueKind === 'secret') {
    return { ...out, status: 'NEEDS_USER_INPUT', reason: 'You choose or approve the password during registration review', plan: 'DECIDE' };
  }
  if (resolved.valueKind === 'decision') {
    // Autopilot on an application form: accept terms only with the user's
    // standing authorisation; marketing opt-ins are always declined.
    if (ctx.phase === 'APPLICATION' && ctx.autopilot && field.controlType === 'checkbox') {
      if (entry.key === 'termsAcceptance' && ctx.autopilot.authorizeSubmission) {
        return { ...out, status: null, plan: 'FILL', fill: { kind: 'check', checked: true }, proposedValue: 'Ticked', reason: 'Accepted on your behalf (authorised in Settings)' };
      }
      if (['jobAlertsOptIn', 'careerUpdatesOptIn'].includes(entry.key)) {
        return { ...out, status: null, plan: 'FILL', fill: { kind: 'check', checked: false }, proposedValue: 'Not ticked', reason: 'Marketing opt-ins are left off' };
      }
    }
    return {
      ...out,
      status: 'NEEDS_USER_CONFIRMATION',
      reason: resolved.missing,
      plan: 'DECIDE',
      declarationText: out.isDeclaration ? [field.label, ...notes].join('\n').slice(0, 2000) : null,
    };
  }

  // Declarations and legal signatures: completed automatically only with the
  // user's standing authorisation (Settings → Autopilot); otherwise confirmed.
  if (out.isDeclaration) {
    const fmt = resolved.value === null ? null : formatForControl({ ...field, profileKey: entry.key }, resolved, ctx);
    if (ctx.autopilot?.authorizeSubmission && fmt && fmt.fill) {
      return {
        ...out,
        status: null,
        plan: 'FILL',
        fill: fmt.fill,
        proposedValue: fmt.display ? String(fmt.display) : null,
        declarationText: [field.label, ...notes].join('\n').slice(0, 2000),
        reason: 'Signed on your behalf (authorised in Settings)',
      };
    }
    return {
      ...out,
      status: 'NEEDS_USER_CONFIRMATION',
      reason: 'Legal declaration — you must read and approve it',
      requiresConfirmation: true,
      declarationText: [field.label, ...notes].join('\n').slice(0, 2000),
      proposedValue: fmt && fmt.display ? String(fmt.display) : null,
      fill: fmt && fmt.fill ? fmt.fill : null,
      plan: 'CONFIRM',
    };
  }

  if (resolved.notApplicable) {
    if (field.required === true) {
      return { ...out, status: 'NEEDS_USER_INPUT', reason: `The portal marks this required, but: ${resolved.notApplicable}. Check whether it applies.` };
    }
    return { ...out, status: 'OPTIONAL_NOT_FILLED', reason: `Not applicable — ${resolved.notApplicable}` };
  }
  if (resolved.value === null || resolved.value === undefined) {
    // Not in the profile: use an earlier answer if the bot has one (also for
    // optional fields); otherwise ask for required ones and remember.
    const remembered = learning && !out.group ? fromMemory(field, out, ctx, entry.key) : null;
    if (remembered) return remembered;
    const blank = { ...out, ...blankStatus(field, resolved.missing || 'No value in your profile'), noRecord: Boolean(resolved.noRecord) };
    return learning && blank.status === 'NEEDS_USER_INPUT' && !out.group ? { ...blank, learnable: true } : blank;
  }

  const fmt = formatForControl({ ...field, profileKey: entry.key }, resolved, ctx);
  if (fmt.error) {
    const remembered = learning ? fromMemory(field, out, ctx, entry.key) : null;
    if (remembered) return remembered;
    const isOption = /option/i.test(fmt.error);
    return { ...out, status: isOption ? 'NEEDS_USER_INPUT' : 'AMBIGUOUS_MAPPING', reason: fmt.error, proposedValue: valueToString(resolved.value), learnable: learning };
  }
  out.proposedValue = fmt.display !== undefined && fmt.display !== null ? String(fmt.display) : null;
  out.fill = fmt.fill || null;

  // Email that differs from the verified account email needs confirmation.
  // The portal email the user chose in Settings needs no extra confirmation.
  const chosenPortalEmail = Boolean(ctx.autopilot?.portalEmailChosen && ctx.portalEmail && String(resolved.value).toLowerCase() === String(ctx.portalEmail).toLowerCase());
  const emailUnverified = !ctx.autopilot?.fillSensitive && !chosenPortalEmail && ['email', 'emailConfirm'].includes(entry.key) && ctx.accountEmail && String(resolved.value).toLowerCase() !== String(ctx.accountEmail).toLowerCase() && !ctx.profileEmailVerified;
  // Sensitive details are filled straight from the profile when the user
  // turned on "fill sensitive details automatically" (the default).
  const sensitiveNeedsOk = entry.confirm && !ctx.autopilot?.fillSensitive;

  const confirmReason = fmt.needsConfirmation || resolved.derived || (sensitiveNeedsOk ? 'Sensitive personal detail — confirm before it is entered' : null) || (emailUnverified ? 'This email differs from your verified account email — confirm it' : null);
  if (confirmReason) {
    return { ...out, status: 'NEEDS_USER_CONFIRMATION', reason: confirmReason, requiresConfirmation: true, plan: fmt.fill ? 'CONFIRM' : 'NONE' };
  }
  return { ...out, status: null, plan: 'FILL', reason: out.sensitive ? 'Filled from your profile (sensitive)' : null };
}

function valueToString(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'object' && v.label) return v.label;
  return String(v);
}

/**
 * Map every field of one detection pass. Adds context that depends on the
 * whole form (is there a separate calling-code field?).
 */
function mapFields(fields, profile, ctx) {
  const hasSeparateCallingCode = fields.some((f) => {
    const p = pickEntry(f, ctx.phase, ctx.adapter);
    return p.entry && p.entry.key === 'phoneCountryCode';
  });
  const fullCtx = {
    ...ctx,
    hasSeparateCallingCode,
    callingCode: profile?.contact?.phoneCountryCode || null,
    profileEmailVerified: Boolean(profile?.contact?.emailVerified),
  };
  return fields.map((f) => ({ field: f, mapping: mapField(f, profile, fullCtx) }));
}

// Attach on-disk paths to selected documents for the uploader.
function documentsContext(app, docs, filePathFor) {
  const withPath = (d) => (d ? { _id: d._id, label: d.label, originalName: d.originalName, extension: d.extension, mimeType: d.mimeType, filePath: filePathFor(d) } : null);
  return {
    resume: withPath(docs.resume),
    coverLetter: withPath(docs.coverLetter),
    additional: (docs.additional || []).map(withPath).filter(Boolean),
  };
}

module.exports = { mapField, mapFields, findCandidates, pickEntry, documentsContext, CONFIDENCE_THRESHOLD };
