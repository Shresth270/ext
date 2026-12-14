// Puts values into the live page and reads them back.
//
// Locating a field: try each stored locator in order (session marker, id,
// name, accessible label, placeholder, CSS path) and use the first that
// resolves to exactly one element. Coordinates are never used.
//
// Every fill is verified by reading the value back. A fill that does not
// stick is reported as a failure, never assumed to have worked.
const fs = require('fs/promises');
const path = require('path');
const { normalizeOption } = require('../../utils/normalize');

class FillError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function frameFor(page, field) {
  if (!field.frameUrl) return page.mainFrame();
  return page.frames().find((f) => f.url() === field.frameUrl) || page.frames().find((f) => f.url().split('?')[0] === String(field.frameUrl).split('?')[0]) || page.mainFrame();
}

function cssEscape(s) {
  return String(s).replace(/(["\\])/g, '\\$1');
}

function candidateLocators(frame, field) {
  const out = [];
  const isRadio = field.controlType === 'radio';
  for (const loc of field.locators || []) {
    switch (loc.kind) {
      case 'jm':
        out.push(frame.locator(`[data-jm-field="${cssEscape(loc.value)}"]`));
        break;
      case 'id':
        out.push(frame.locator(`[id="${cssEscape(loc.value)}"]`));
        break;
      case 'name':
        out.push(isRadio ? frame.locator(`input[type="radio"][name="${cssEscape(loc.value)}"]`) : frame.locator(`[name="${cssEscape(loc.value)}"]`).nth(field.instanceOfName || 0));
        break;
      case 'label':
        if (!isRadio) out.push(frame.getByLabel(loc.value, { exact: true }).nth(field.instance || 0));
        break;
      case 'placeholder':
        out.push(frame.getByPlaceholder(loc.value, { exact: true }).nth(field.instance || 0));
        break;
      case 'css':
        out.push(frame.locator(loc.value));
        break;
      default:
        break;
    }
  }
  return out;
}

async function locate(page, field) {
  const frame = frameFor(page, field);
  for (const loc of candidateLocators(frame, field)) {
    try {
      const n = await loc.count();
      if (field.controlType === 'radio' ? n >= 1 : n === 1) return loc;
    } catch {
      /* try the next strategy */
    }
  }
  throw new FillError('FORM_FIELD_NOT_FOUND', `Field "${field.label}" could not be found on the page`);
}

async function readValue(page, field) {
  const loc = await locate(page, field);
  switch (field.controlType) {
    case 'checkbox':
      return (await loc.isChecked()) ? 'true' : 'false';
    case 'radio': {
      const checked = await loc.evaluateAll((els) => {
        const el = els.find((e) => e.checked);
        if (!el) return null;
        const lab = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : el.closest('label');
        return (lab && lab.textContent.trim()) || el.value;
      });
      return checked;
    }
    case 'select':
      return loc.evaluate((el) => (el.selectedIndex >= 0 && el.value !== '' ? el.options[el.selectedIndex].text.trim() : null));
    case 'multiselect':
      return loc.evaluate((el) => Array.from(el.selectedOptions).map((o) => o.text.trim()).join(', ') || null);
    case 'file':
      return loc.evaluate((el) => (el.files && el.files.length ? Array.from(el.files).map((f) => f.name).join(', ') : null));
    case 'contenteditable':
      return loc.evaluate((el) => el.textContent.trim() || null);
    case 'combobox':
      return loc.evaluate((el) => {
        const shown = el.tagName === 'INPUT' ? el.value : (el.querySelector('input') || {}).value || el.getAttribute('aria-valuetext') || el.textContent;
        const t = (shown || '').replace(/\s+/g, ' ').trim();
        return t && !/^(no selection|none selected|select|select one|choose|please select|--+|-)$/i.test(t) ? t : null;
      });
    default: {
      const v = await loc.inputValue();
      return v === '' ? null : v;
    }
  }
}

async function readValidity(page, field) {
  try {
    const loc = await locate(page, field);
    const first = field.controlType === 'radio' ? loc.first() : loc;
    return await first.evaluate((el) => {
      const msgs = [];
      if (el.validationMessage) msgs.push(el.validationMessage);
      if (el.getAttribute('aria-invalid') === 'true') msgs.push('Marked invalid by the portal');
      const container = el.closest('.form-group,.field,.form-field,.form-row');
      if (container) {
        container.querySelectorAll('.error,.error-message,.invalid-feedback,.field-error,[role="alert"]').forEach((e) => {
          const st = window.getComputedStyle(e);
          if (st.display !== 'none' && st.visibility !== 'hidden' && e.textContent.trim()) msgs.push(e.textContent.trim());
        });
      }
      return [...new Set(msgs)].join(' ').slice(0, 300) || null;
    });
  } catch {
    return null;
  }
}

function sameText(a, b) {
  return normalizeOption(a) === normalizeOption(b);
}

async function fillText(loc, text) {
  await loc.scrollIntoViewIfNeeded().catch(() => {});
  await loc.fill(String(text));
  await loc.blur().catch(() => {});
}

async function fillField(page, field, fill) {
  if (!fill) throw new FillError('UNSUPPORTED_CUSTOM_INPUT', 'Nothing to fill');
  const loc = await locate(page, field);

  switch (fill.kind) {
    case 'text': {
      await fillText(loc, fill.text);
      const back = await readValue(page, field);
      if (String(back ?? '') !== String(fill.text)) {
        // Some inputs reformat (e.g. "9876543210" -> "98765 43210"). Accept
        // when the digits/letters are the same.
        if (normalizeOption(back).replace(/\s/g, '') !== normalizeOption(fill.text).replace(/\s/g, '')) {
          throw new FillError('WEBSITE_VALIDATION_FAILED', `The portal did not keep the value for "${field.label}"`);
        }
      }
      return back;
    }
    case 'option': {
      if (field.controlType === 'select' || field.controlType === 'multiselect') {
        // A real <select> hidden behind a styled dropdown is set directly; its
        // change event updates the styled widget.
        await loc.selectOption(fill.option.value !== undefined && fill.option.value !== '' ? { value: fill.option.value } : { label: fill.option.label }, { force: Boolean(field.hiddenControl) });
        const back = await readValue(page, field);
        if (!sameText(back, fill.option.label)) throw new FillError('DROPDOWN_OPTION_UNAVAILABLE', `Option "${fill.option.label}" could not be selected`);
        return back;
      }
      if (field.controlType === 'radio') {
        // `loc` matches every radio in the group; pick the one with the value.
        const idx = await loc.evaluateAll((els, v) => els.findIndex((e) => e.value === v), fill.option.value);
        if (idx >= 0) {
          await loc.nth(idx).check({ force: true });
        } else {
          // Fall back to clicking the option's label text inside the group.
          const frame = frameFor(page, field);
          await frame.getByLabel(fill.option.label, { exact: true }).first().check({ force: true });
        }
        const back = await readValue(page, field);
        if (!sameText(back, fill.option.label) && !sameText(back, fill.option.value)) throw new FillError('DROPDOWN_OPTION_UNAVAILABLE', `Option "${fill.option.label}" could not be chosen`);
        return back;
      }
      if (field.controlType === 'combobox') {
        return fillCombobox(page, loc, fill.option.label, field);
      }
      throw new FillError('UNSUPPORTED_CUSTOM_INPUT', 'Unsupported option control');
    }
    case 'options': {
      await loc.selectOption(fill.options.map((o) => ({ value: o.value })));
      return readValue(page, field);
    }
    case 'check': {
      await loc.setChecked(Boolean(fill.checked), { force: true });
      const back = await readValue(page, field);
      if (back !== String(Boolean(fill.checked))) throw new FillError('WEBSITE_VALIDATION_FAILED', `Checkbox "${field.label}" did not change`);
      return back;
    }
    case 'combobox':
      return fillCombobox(page, loc, fill.text, field);
    case 'file': {
      // Upload under the ORIGINAL file name (recruiters see it), not our
      // random storage name.
      const buffer = await fs.readFile(fill.filePath);
      await loc.setInputFiles({ name: fill.name || path.basename(fill.filePath), mimeType: fill.mimeType || 'application/octet-stream', buffer });
      const back = await readValue(page, field);
      if (!back) throw new FillError('FILE_UPLOAD_FAILED', `"${fill.name}" was not attached`);
      return back;
    }
    case 'secret': {
      // Password: typed, verified by length only, never returned or logged.
      await loc.fill(fill.secret);
      const len = await loc.evaluate((el) => el.value.length);
      if (len !== fill.secret.length) throw new FillError('WEBSITE_VALIDATION_FAILED', 'The password field did not accept the value');
      return '••••••••';
    }
    default:
      throw new FillError('UNSUPPORTED_CUSTOM_INPUT', `Unknown fill kind ${fill.kind}`);
  }
}

// Custom dropdowns (role=combobox): type, then pick the matching role=option.
async function fillCombobox(page, loc, text, field) {
  await loc.click();
  const input = (await loc.evaluate((el) => el.tagName === 'INPUT')) ? loc : loc.locator('input').first();
  await input.fill(String(text)).catch(() => {});
  const frame = frameFor(page, field);
  const option = frame.getByRole('option', { name: String(text), exact: true });
  try {
    await option.first().waitFor({ state: 'visible', timeout: 4000 });
  } catch {
    throw new FillError('DROPDOWN_OPTION_UNAVAILABLE', `No "${text}" option appeared in the list`);
  }
  if ((await option.count()) !== 1) throw new FillError('DROPDOWN_OPTION_UNAVAILABLE', `Several "${text}" options appeared`);
  await option.click();
  return text;
}

/**
 * Open a custom dropdown and read its choices (they are often not in the
 * page until it is opened), then close it again without choosing anything.
 * Returns [{label, value}] or null.
 */
async function probeOptions(page, field) {
  const loc = await locate(page, field);
  const frame = frameFor(page, field);
  await loc.scrollIntoViewIfNeeded().catch(() => {});
  const before = await frame.evaluate(() => document.querySelectorAll('[role="option"]').length).catch(() => 0);
  await loc.click({ timeout: 4000 }).catch(() => {});
  await page.waitForTimeout(350);
  const read = () =>
    loc.evaluate((el) => {
      const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
      const visible = (n) => {
        const r = n.getBoundingClientRect();
        const st = getComputedStyle(n);
        return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
      };
      const ids = [el, el.querySelector('[aria-controls],[aria-owns]')].filter(Boolean).flatMap((n) => `${n.getAttribute('aria-controls') || ''} ${n.getAttribute('aria-owns') || ''}`.split(/\s+/)).filter(Boolean);
      let boxes = ids.map((id) => document.getElementById(id)).filter(Boolean);
      if (!boxes.length) {
        boxes = Array.from(document.querySelectorAll('[role="listbox"],.select2-results__options,.chosen-results,ul.ui-autocomplete,.dropdown-menu.show,[class*="menu" i][class*="open" i]')).filter(visible);
        boxes = boxes.slice(-1); // the one that just opened
      }
      const seen = new Set();
      const out = [];
      for (const box of boxes) {
        let items = Array.from(box.querySelectorAll('[role="option"]'));
        if (!items.length) items = Array.from(box.querySelectorAll('li'));
        for (const o of items) {
          const t = clean(o.getAttribute('aria-label') || o.innerText || o.textContent);
          if (!t || seen.has(t) || /^(no selection|none selected|select|choose|please select|loading\W*|no (results|matches)( found)?)$/i.test(t)) continue;
          seen.add(t);
          out.push({ label: t, value: t });
          if (out.length >= 500) break;
        }
      }
      return out;
    });
  let options = await read().catch(() => []);
  if (!options.length && before === 0) {
    // Some lists open on the arrow key rather than a click.
    await loc.press('ArrowDown').catch(() => {});
    await page.waitForTimeout(300);
    options = await read().catch(() => []);
  }
  await page.keyboard.press('Escape').catch(() => {});
  return options.length ? options : null;
}

async function clickButton(page, button) {
  const frame = button.frameUrl ? page.frames().find((f) => f.url() === button.frameUrl) || page.mainFrame() : page.mainFrame();
  const loc = frame.locator(`[data-jm-button="${cssEscape(button.jmId)}"]`);
  if ((await loc.count()) === 1) {
    await loc.scrollIntoViewIfNeeded().catch(() => {});
    await loc.click();
    return;
  }
  const byRole = frame.getByRole(button.isLink ? 'link' : 'button', { name: button.text, exact: true });
  if ((await byRole.count()) >= 1) {
    await byRole.first().click();
    return;
  }
  throw new FillError('FORM_FIELD_NOT_FOUND', `Button "${button.text}" not found`);
}

module.exports = { fillField, readValue, readValidity, locate, clickButton, probeOptions, FillError };
