// Turns a live page into a structured description of its form:
// fields (with sections and repeat-instance numbers), buttons, notes, errors.
//
// It runs pageInspector inside the main frame and inside child frames that
// can hold a form (many career portals embed the form in an iframe). Known
// CAPTCHA provider frames are skipped — we never read or touch their content.
const { inspectPageInBrowser } = require('./pageInspector');
const { normalizeLabel } = require('../../utils/normalize');

const CHALLENGE_FRAME_RE = /(recaptcha|hcaptcha\.com|challenges\.cloudflare\.com|arkoselabs|funcaptcha)/i;

function cleanLabel(label) {
  return String(label || '')
    .replace(/\s*\*+\s*/g, ' ')
    .replace(/\(\s*(required|mandatory)\s*\)/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/[:\s]+$/, '')
    .trim()
    .slice(0, 300);
}

// "Work Experience 2", "Work Experience #2", "Language (2)" -> "Work Experience", "Language"
function sectionBase(section) {
  return String(section || 'General')
    .replace(/(\s+#?\s*\d+|\s*\(\s*\d+\s*\)|\s*#\s*\d+)\s*$/, '')
    .trim() || 'General';
}

function slug(s) {
  return normalizeLabel(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'x';
}

function buildLocators(f) {
  const locators = [{ kind: 'jm', value: f.jmId }];
  if (f.htmlId && !/\d{4,}|^ember|^ext-gen|^react-select-\d/.test(f.htmlId)) locators.push({ kind: 'id', value: f.htmlId });
  if (f.name) locators.push({ kind: 'name', value: f.name, controlType: f.controlType });
  if (f.label && f.label !== f.name) locators.push({ kind: 'label', value: cleanLabel(f.label) });
  if (f.placeholder) locators.push({ kind: 'placeholder', value: f.placeholder });
  if (f.cssPath) locators.push({ kind: 'css', value: f.cssPath });
  return locators;
}

// Instance numbers for repeated sections/labels, then a stable fieldId.
// The same field gets the same id after a re-detection, which lets the
// workflow carry over the user's earlier answers.
function finalizeFields(fields) {
  const seen = new Map();
  for (const f of fields) {
    f.label = cleanLabel(f.label);
    f.sectionBase = sectionBase(f.section);
    const k = `${f.sectionBase}::${normalizeLabel(f.label)}::${f.controlType === 'radio' ? 'radio' : 'x'}`;
    const n = seen.get(k) || 0;
    seen.set(k, n + 1);
    f.instance = n;
    f.fieldId = `${slug(f.sectionBase)}|${slug(f.label)}|${n}`;
    f.locators = buildLocators(f);
  }
  return fields;
}

async function inspectFrame(frame) {
  try {
    return await frame.evaluate(inspectPageInBrowser, { stamp: true });
  } catch {
    return null; // detached or cross-origin frame that refused evaluation
  }
}

async function detect(page) {
  const frames = page.frames().filter((f) => !CHALLENGE_FRAME_RE.test(f.url()) && f.url() !== 'about:blank');
  const main = page.mainFrame();
  const results = [];
  for (const frame of [main, ...frames.filter((f) => f !== main)]) {
    const r = await inspectFrame(frame);
    if (r) results.push({ frame, frameUrl: frame === main ? null : frame.url(), r });
  }
  const mainResult = results[0]?.r || { url: page.url(), title: '', text: '', headings: [], sectionNotes: {}, fields: [], buttons: [], errors: [], challenge: {}, passwordCount: 0 };

  const fields = [];
  const buttons = [];
  const sectionNotes = { ...mainResult.sectionNotes };
  const errors = [...mainResult.errors];
  let text = mainResult.text;

  for (const { frameUrl, r } of results) {
    for (const f of r.fields) fields.push({ ...f, frameUrl });
    for (const b of r.buttons) buttons.push({ ...b, frameUrl });
    if (frameUrl) {
      Object.assign(sectionNotes, r.sectionNotes);
      errors.push(...r.errors);
      text += `\n${r.text}`;
    }
  }

  finalizeFields(fields);

  return {
    url: page.url(),
    title: mainResult.title,
    text: text.slice(0, 40000),
    headings: mainResult.headings,
    sectionNotes,
    fields,
    buttons,
    errors: [...new Set(errors)],
    challenge: mainResult.challenge,
    passwordCount: fields.filter((f) => f.controlType === 'password').length,
    frameUrls: page.frames().map((f) => f.url()),
  };
}

module.exports = { detect, finalizeFields, cleanLabel, sectionBase };
