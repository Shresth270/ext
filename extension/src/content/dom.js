// Reading and filling form controls in the page, the way the site's own
// scripts expect: the value is set through the browser's native setter and
// the usual input / change / blur events are sent, so React, Angular, SAP UI5
// and jQuery forms all notice the new value. Nothing here clicks Submit.
const { matchOption, normalizeOption } = require('../engine/engine');

const PLACEHOLDER = /^(no selection|none selected|select|select one|select an option|choose|choose one|please select|please choose|--+|-|loading\W*|no (results|matches)( found)?)$/i;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

class FillError extends Error {}

function elsOf(field) {
  return Array.from(document.querySelectorAll(`[data-jm-field="${CSS.escape(field.jmId)}"]`));
}

function elOf(field) {
  return elsOf(field)[0] || null;
}

function labelOfRadio(r) {
  const lab = r.id ? document.querySelector(`label[for="${CSS.escape(r.id)}"]`) : r.closest('label');
  return clean(lab && lab.textContent) || r.value;
}

// The value a person sees in the control right now (null when empty).
function readValue(field) {
  const els = elsOf(field);
  const el = els[0];
  if (!el) return undefined; // the control is gone
  switch (field.controlType) {
    case 'radio': {
      const checked = els.find((r) => r.checked);
      return checked ? labelOfRadio(checked) : null;
    }
    case 'checkbox':
      return el.checked ? 'true' : 'false';
    case 'select':
      return el.selectedIndex >= 0 && el.value !== '' ? clean(el.options[el.selectedIndex].text) : null;
    case 'multiselect':
      return Array.from(el.selectedOptions).map((o) => clean(o.text)).join(', ') || null;
    case 'file':
      return el.files && el.files.length ? Array.from(el.files).map((f) => f.name).join(', ') : null;
    case 'combobox': {
      const shown = el.tagName === 'INPUT' ? el.value : (el.querySelector('input:not([type="hidden"])') || {}).value || el.getAttribute('aria-valuetext') || el.textContent;
      const t = clean(shown);
      return t && !PLACEHOLDER.test(t) ? t : null;
    }
    case 'contenteditable':
      return clean(el.textContent) || null;
    default:
      return el.value === '' || el.value === undefined ? null : el.value;
  }
}

function isEmpty(field, value) {
  if (value === null || value === undefined || value === '') return true;
  if (field.controlType === 'checkbox') return value !== 'true';
  return false;
}

function sameText(a, b) {
  const n = (s) => normalizeOption(s).replace(/\s/g, '');
  return n(a) === n(b);
}

function setNative(el, value) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, 'value');
  if (desc && desc.set) desc.set.call(el, value);
  else el.value = value;
}

function fire(el, type) {
  const Ctor = type === 'input' ? InputEvent : Event;
  el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: type !== 'change', composed: true }));
}

// A plain click as the page sees it: pointer/mouse down, up, click.
function press(el) {
  const r = el.getBoundingClientRect();
  const opts = { bubbles: true, cancelable: true, composed: true, view: window, button: 0, buttons: 1, clientX: r.left + Math.min(r.width / 2, 20), clientY: r.top + r.height / 2 };
  el.dispatchEvent(new PointerEvent('pointerdown', { ...opts, pointerType: 'mouse', isPrimary: true }));
  el.dispatchEvent(new MouseEvent('mousedown', opts));
  if (typeof el.focus === 'function') el.focus({ preventScroll: true });
  el.dispatchEvent(new PointerEvent('pointerup', { ...opts, buttons: 0, pointerType: 'mouse', isPrimary: true }));
  el.dispatchEvent(new MouseEvent('mouseup', { ...opts, buttons: 0 }));
  el.dispatchEvent(new MouseEvent('click', { ...opts, buttons: 0 }));
}

function key(el, k) {
  const code = { ArrowDown: 'ArrowDown', Escape: 'Escape', Enter: 'Enter' }[k] || k;
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, code, bubbles: true, cancelable: true, composed: true }));
  el.dispatchEvent(new KeyboardEvent('keyup', { key: k, code, bubbles: true, cancelable: true, composed: true }));
}

async function fillText(field, el, text) {
  el.focus({ preventScroll: true });
  setNative(el, text);
  fire(el, 'input');
  fire(el, 'change');
  el.dispatchEvent(new FocusEvent('blur', { bubbles: false }));
  el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  await sleep(0);
  const back = readValue(field);
  if (!sameText(back, text)) throw new FillError(`The site did not keep the value for "${field.label}"`);
  return back;
}

function selectOption(field, el, option) {
  const opts = Array.from(el.options);
  let target = option.value !== undefined && option.value !== '' ? opts.find((o) => o.value === option.value) : null;
  if (!target) target = opts.find((o) => sameText(o.text, option.label));
  if (!target) throw new FillError(`Option "${option.label}" is not in the list`);
  el.focus({ preventScroll: true });
  setNative(el, target.value);
  target.selected = true;
  fire(el, 'input');
  fire(el, 'change');
  el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  const back = readValue(field);
  if (!sameText(back, option.label) && !sameText(back, target.text)) throw new FillError(`Option "${option.label}" could not be selected`);
  return back;
}

function chooseRadio(field, option) {
  const radios = elsOf(field);
  const r = radios.find((x) => x.value === option.value) || radios.find((x) => sameText(labelOfRadio(x), option.label));
  if (!r) throw new FillError(`Choice "${option.label}" is not on the page`);
  if (!r.checked) r.click();
  if (!r.checked) {
    r.checked = true;
    fire(r, 'input');
    fire(r, 'change');
  }
  const back = readValue(field);
  if (!sameText(back, option.label) && !sameText(back, option.value)) throw new FillError(`Choice "${option.label}" could not be made`);
  return back;
}

function setCheck(field, el, checked) {
  if (el.checked !== checked) el.click();
  if (el.checked !== checked) {
    el.checked = checked;
    fire(el, 'input');
    fire(el, 'change');
  }
  if (el.checked !== checked) throw new FillError(`Checkbox "${field.label}" did not change`);
  return String(checked);
}

function selectMany(field, el, options) {
  const wanted = new Set(options.map((o) => o.value));
  for (const o of el.options) o.selected = wanted.has(o.value);
  fire(el, 'input');
  fire(el, 'change');
  return readValue(field);
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function attachFile(field, el, doc) {
  if (!doc || !doc.dataBase64) throw new FillError('No file saved in the extension');
  const file = new File([base64ToBytes(doc.dataBase64)], doc.name, { type: doc.mimeType || 'application/octet-stream', lastModified: Date.now() });
  const dt = new DataTransfer();
  dt.items.add(file);
  el.files = dt.files;
  fire(el, 'input');
  fire(el, 'change');
  const back = readValue(field);
  if (!back) throw new FillError(`"${doc.name}" was not attached`);
  return back;
}

// ---------------------------------------------------------------- custom dropdowns
const visible = (n) => {
  const r = n.getBoundingClientRect();
  const st = getComputedStyle(n);
  return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
};

const LIST_BOXES =
  '[role="listbox"],.select2-results__options,.chosen-results,ul.ui-autocomplete,.dropdown-menu.show,[class*="menu" i][class*="open" i],[class*="-menu"],[class*="MenuList"],[class*="listbox" i]';

// Visible list-like boxes right now (to tell which one a click opened).
function listBoxes() {
  return Array.from(document.querySelectorAll(LIST_BOXES)).filter(visible);
}

// The list a custom dropdown opened: via aria-controls / aria-owns, else a
// list box that appeared after the click, else the last visible one.
function openListItems(el, before) {
  const ids = [el, el.querySelector('[aria-controls],[aria-owns]')]
    .filter(Boolean)
    .flatMap((n) => `${n.getAttribute('aria-controls') || ''} ${n.getAttribute('aria-owns') || ''}`.split(/\s+/))
    .filter(Boolean);
  let boxes = ids.map((id) => document.getElementById(id)).filter(Boolean);
  if (!boxes.length) {
    const now = listBoxes().filter((b) => !b.contains(el));
    const fresh = before ? now.filter((b) => !before.has(b)) : [];
    boxes = fresh.length ? fresh.slice(-1) : now.slice(-1);
  }
  const seen = new Set();
  const out = [];
  for (const box of boxes) {
    let items = Array.from(box.querySelectorAll('[role="option"]'));
    if (!items.length) items = Array.from(box.querySelectorAll('li,[id*="-option-"],[class*="option" i]'));
    for (const o of items) {
      if (!visible(o)) continue;
      const t = clean(o.getAttribute('aria-label') || o.innerText || o.textContent);
      if (!t || seen.has(t) || PLACEHOLDER.test(t)) continue;
      seen.add(t);
      out.push({ label: t, value: t, el: o });
      if (out.length >= 500) break;
    }
  }
  return out;
}

function closeList(el) {
  key(el, 'Escape');
  if (el.getAttribute('aria-expanded') === 'true') {
    key(document.activeElement || document.body, 'Escape');
  }
  if (el.getAttribute('aria-expanded') === 'true') press(el);
}

// Opens a dropdown whose choices only appear when it is opened, reads them
// and closes it again.
async function probeOptions(field) {
  const el = elOf(field);
  if (!el) return null;
  const optionsBefore = document.querySelectorAll('[role="option"]').length;
  const before = new Set(listBoxes());
  press(el);
  await sleep(300);
  let items = openListItems(el, before);
  if (!items.length && optionsBefore === 0) {
    key(el.tagName === 'INPUT' ? el : el.querySelector('input') || el, 'ArrowDown');
    await sleep(250);
    items = openListItems(el, before);
  }
  closeList(el);
  await sleep(60);
  return items.length ? items.map(({ label, value }) => ({ label, value })) : null;
}

async function fillCombobox(field, el, text) {
  const input = el.tagName === 'INPUT' ? el : el.querySelector('input:not([type="hidden"])');
  if (sameText(readValue(field), text)) return readValue(field);
  const before = new Set(listBoxes());
  press(el);
  await sleep(150);
  if (input && !input.readOnly) {
    setNative(input, text);
    fire(input, 'input');
    await sleep(250);
  }
  let pick = null;
  for (let t = 0; t < 20 && !pick; t += 1) {
    const items = openListItems(el, before);
    pick = items.find((i) => sameText(i.label, text)) || null;
    if (!pick && items.length) {
      const m = matchOption(text, items, 'generic');
      if (m.option) pick = items.find((i) => i.label === m.option.label) || null;
      if (!pick && t > 4) break;
    }
    if (!pick) await sleep(120);
  }
  if (!pick) {
    closeList(el);
    throw new FillError(`No "${text}" choice appeared in the list`);
  }
  pick.el.scrollIntoView({ block: 'nearest' });
  press(pick.el);
  await sleep(150);
  const back = readValue(field);
  if (!back || (!sameText(back, text) && !sameText(back, pick.label))) {
    closeList(el);
    throw new FillError(`"${text}" could not be chosen`);
  }
  return back;
}

/** Fill one field as the mapper planned. Returns what the control now shows. */
async function fillField(field, fill, docs) {
  const el = elOf(field);
  if (!el) throw new FillError('The field is no longer on the page');
  switch (fill.kind) {
    case 'text':
      if (field.controlType === 'combobox') return fillCombobox(field, el, fill.text);
      return fillText(field, el, fill.text);
    case 'option':
      if (field.controlType === 'select' || field.controlType === 'multiselect') return selectOption(field, el, fill.option);
      if (field.controlType === 'radio') return chooseRadio(field, fill.option);
      if (field.controlType === 'combobox') return fillCombobox(field, el, fill.option.label);
      throw new FillError('Unsupported choice control');
    case 'options':
      return selectMany(field, el, fill.options);
    case 'check':
      return setCheck(field, el, Boolean(fill.checked));
    case 'combobox':
      return fillCombobox(field, el, fill.text);
    case 'file':
      return attachFile(field, el, docs && docs[fill.documentId]);
    default:
      throw new FillError(`Cannot fill this kind of field (${fill.kind})`);
  }
}

// The element that gets the coloured outline: the control itself, or what a
// person actually sees for it (styled dropdown, label of a hidden checkbox,
// the box around a radio group).
function markTarget(field) {
  const els = elsOf(field);
  const el = els[0];
  if (!el) return null;
  if (field.controlType === 'radio') {
    return el.closest('[role="radiogroup"],fieldset,.form-group,.field,.form-field,.form-row') || el.parentElement;
  }
  if (visible(el) && !['checkbox', 'file'].includes(field.controlType)) return el;
  if (el.tagName === 'SELECT') {
    const host = [el.nextElementSibling, el.parentElement].find((x) => x && visible(x) && x.tagName !== 'FORM' && x.tagName !== 'BODY');
    if (host) return host;
  }
  const lab = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : el.closest('label');
  if (['checkbox', 'file'].includes(field.controlType)) {
    const box = el.closest('.form-group,.field,.form-field,.form-row');
    if (box && visible(box)) return box;
    if (lab && visible(lab)) return lab;
  }
  if (lab && visible(lab)) return lab;
  let cur = el.parentElement;
  for (let i = 0; cur && i < 3; i += 1, cur = cur.parentElement) if (visible(cur)) return cur;
  return null;
}

module.exports = { readValue, isEmpty, fillField, probeOptions, markTarget, elOf, sameText, sleep, FillError };
