// This function runs INSIDE the web page (via Playwright frame.evaluate), so it
// may only use browser APIs — no Node modules and no variables from outside.
//
// It reads the page the way a careful human would:
//   - every visible form control, with its visible label, type, required flag,
//     options, current value and the section heading it sits under
//   - buttons (to find Add / Remove / Submit / Create account / Sign in)
//   - headings and short instruction notes per section
//   - visible error messages
//   - signals used by the challenge and account detectors
//
// Each control gets a `data-jm-field` attribute for this browser session so
// the filler can find it again quickly. The filler also keeps label, id, name
// and placeholder locators as fallbacks in case the page re-renders.

/* eslint-disable no-undef */
function inspectPageInBrowser(opts) {
  const options = opts || {};
  const MAX_TEXT = 20000;

  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const isVisible = (el) => {
    if (!el || !el.isConnected) return false;
    if (el.closest('[hidden],[aria-hidden="true"]')) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const textOf = (el) => (el ? clean(el.innerText || el.textContent || '') : '');

  const HEADING_SELECTOR =
    'h1,h2,h3,h4,h5,h6,legend,[role="heading"],.section-title,.sectionTitle,.section-header,.sectionHeader,.panel-title,.form-section-title';

  // ---- section tracking: walk the DOM in order, remember the last heading
  const sectionOf = new Map();
  const sectionNotes = {};
  const headings = [];
  let currentSection = 'General';
  const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_ELEMENT);
  let node = walker.currentNode;
  // A <legend> that only labels one radio/checkbox group ("Gender") is a field
  // label, not a section heading.
  const isSingleGroupLegend = (el) => {
    if (el.tagName !== 'LEGEND' || !el.parentElement) return false;
    const names = new Set(
      Array.from(el.parentElement.querySelectorAll('input,select,textarea')).map((c) =>
        c.type === 'radio' || c.type === 'checkbox' ? `g:${c.name}` : `c:${c.name || c.id || Math.random()}`
      )
    );
    return names.size <= 1;
  };
  while (node) {
    if (node.matches && node.matches(HEADING_SELECTOR) && isVisible(node) && !isSingleGroupLegend(node)) {
      // Strip icon glyphs such as a collapse chevron "⌄" in front of the title.
      const t = textOf(node).replace(/^[^\p{L}\p{N}]+/u, '').trim();
      if (t && t.length <= 120) {
        currentSection = t;
        headings.push({ text: t, level: node.tagName });
      }
    } else if (node.matches && node.matches('input,select,textarea,[role="combobox"],[role="radiogroup"],[contenteditable="true"],button,a,[role="button"]')) {
      sectionOf.set(node, currentSection);
    } else if (node.matches && node.matches('p,.instruction,.instructions,.help-text,.helptext,.note,.form-note,small') && isVisible(node)) {
      const t = textOf(node);
      if (t && t.length > 10 && t.length < 400) {
        (sectionNotes[currentSection] = sectionNotes[currentSection] || []).push(t);
      }
    }
    node = walker.nextNode();
  }

  // ---- label resolution, most specific first
  const labelFor = (el) => {
    const byIds = (ids) =>
      clean(
        ids
          .split(/\s+/)
          .map((id) => textOf(document.getElementById(id)))
          .join(' ')
      );
    if (el.getAttribute('aria-labelledby')) {
      const t = byIds(el.getAttribute('aria-labelledby'));
      if (t) return t;
    }
    if (el.id) {
      const lab = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (lab && textOf(lab)) return textOf(lab);
    }
    const wrapping = el.closest('label');
    if (wrapping) {
      const clone = wrapping.cloneNode(true);
      clone.querySelectorAll('input,select,textarea,option').forEach((c) => c.remove());
      const t = clean(clone.textContent);
      if (t) return t;
    }
    if (el.getAttribute('aria-label')) return clean(el.getAttribute('aria-label'));
    // A label-like element just before the control inside the same container
    const container = el.closest('.form-group,.field,.form-field,.form-row,.input-group,.control-group,div,td,li');
    // Only trust a container that wraps this one control (plus maybe a
    // sibling), otherwise we would pick up another field's label.
    const controlsInside = container ? container.querySelectorAll('input:not([type="hidden"]),select,textarea').length : 0;
    if (container && controlsInside <= 2) {
      const lab = container.querySelector('label,.label,.field-label,.control-label,span.title');
      if (lab && !lab.contains(el) && textOf(lab) && textOf(lab).length < 200) return textOf(lab);
      // Table layouts: label in the previous cell
      if (container.tagName === 'TD' && container.previousElementSibling) {
        const t = textOf(container.previousElementSibling);
        if (t && t.length < 200) return t;
      }
    }
    if (el.getAttribute('placeholder')) return clean(el.getAttribute('placeholder'));
    if (el.getAttribute('title')) return clean(el.getAttribute('title'));
    if (el.name) return el.name;
    return '';
  };

  const describedBy = (el) => {
    const ids = el.getAttribute('aria-describedby');
    if (!ids) return '';
    return clean(
      ids
        .split(/\s+/)
        .map((id) => textOf(document.getElementById(id)))
        .join(' ')
    );
  };

  const fieldErrorFor = (el) => {
    const parts = [];
    if (el.getAttribute('aria-invalid') === 'true') parts.push(describedBy(el) || 'Marked invalid by the portal');
    const container = el.closest('.form-group,.field,.form-field,.form-row,div');
    if (container) {
      container.querySelectorAll('.error,.error-message,.invalid-feedback,.field-error,[role="alert"]').forEach((e) => {
        if (isVisible(e) && textOf(e)) parts.push(textOf(e));
      });
    }
    return clean([...new Set(parts)].join(' ')).slice(0, 300) || null;
  };

  const usesStarMarkers = Array.from(document.querySelectorAll('label,.label,.field-label')).some((l) => /\*/.test(l.textContent || ''));
  const requiredFlag = (el, rawLabel) => {
    if (el.required || el.getAttribute('aria-required') === 'true') return true;
    if (/\*|\(required\)|\bmandatory\b/i.test(rawLabel)) return true;
    const container = el.closest('.form-group,.field,.form-field,.form-row');
    if (container && /\brequired\b/.test(container.className || '')) return true;
    if (usesStarMarkers) return false;
    return null; // unknown
  };

  const rawLabelText = (el) => {
    // label text including the "*" marker (labelFor strips nothing, but we
    // want the raw text for the required check)
    return labelFor(el);
  };

  // Session markers are STABLE: an element keeps its marker across
  // re-inspections, so stored locators never start pointing at a different
  // element. New elements get a fresh number from a page-wide counter.
  const stamp = (el, prefix) => {
    const attr = prefix === 'f' ? 'data-jm-field' : 'data-jm-button';
    const existing = el.getAttribute(attr);
    if (existing) return existing;
    window.__jmSeq = (window.__jmSeq || 0) + 1;
    const id = `${prefix}${window.__jmSeq}`;
    if (options.stamp !== false) el.setAttribute(attr, id);
    return id;
  };

  const cssPath = (el) => {
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && parts.length < 6) {
      let sel = cur.tagName.toLowerCase();
      if (cur.id && !/\d{3,}/.test(cur.id)) {
        sel += `#${CSS.escape(cur.id)}`;
        parts.unshift(sel);
        break;
      }
      const parent = cur.parentElement;
      if (parent) {
        const same = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
        if (same.length > 1) sel += `:nth-of-type(${same.indexOf(cur) + 1})`;
      }
      parts.unshift(sel);
      cur = parent;
    }
    return parts.join(' > ');
  };

  // ---- dropdowns
  const PLACEHOLDER_OPTION = /^(no selection|none selected|select|select one|select an option|choose|choose one|please select|please choose|--+|-|loading\W*)$/i;
  // Many styled dropdowns (Select2, Chosen, bootstrap-select…) keep the real
  // <select> hidden next to the styled one. The hidden <select> is used as the
  // field (it has the real options); the styled widget is skipped.
  const proxyOf = new Map(); // hidden select -> its visible styled widget
  const skipProxy = new Set();
  document.querySelectorAll('select').forEach((sel) => {
    if (isVisible(sel)) return;
    if (sel.closest('[hidden]')) return;
    const real = Array.from(sel.options).filter((o) => clean(o.text) && !PLACEHOLDER_OPTION.test(clean(o.text)));
    if (!real.length) return;
    const host = [sel.nextElementSibling, sel.parentElement].find((x) => x && isVisible(x) && x.tagName !== 'FORM' && x.tagName !== 'BODY');
    if (!host) return;
    proxyOf.set(sel, host);
    skipProxy.add(host);
    host.querySelectorAll('input,[role="combobox"],[contenteditable="true"]').forEach((x) => skipProxy.add(x));
  });
  // Choices of a custom dropdown that are already in the page (often hidden
  // until opened): via aria-controls / aria-owns.
  const optionsInPage = (el) => {
    const ids = `${el.getAttribute('aria-controls') || ''} ${el.getAttribute('aria-owns') || ''}`.trim();
    for (const id of ids.split(/\s+/).filter(Boolean)) {
      const box = document.getElementById(id);
      if (!box) continue;
      const opts = Array.from(box.querySelectorAll('[role="option"]'))
        .map((o) => clean(o.getAttribute('aria-label') || textOf(o) || o.textContent))
        .filter((t) => t && !PLACEHOLDER_OPTION.test(t));
      if (opts.length) return [...new Set(opts)].slice(0, 500).map((t) => ({ label: t, value: t }));
    }
    return [];
  };
  // Inputs that open a list instead of taking free text.
  const dropdownLike = (el) => {
    const hp = (el.getAttribute('aria-haspopup') || '').toLowerCase();
    if (['listbox', 'true', 'menu', 'tree', 'grid'].includes(hp)) return true;
    if (el.getAttribute('role') === 'combobox') return true;
    if (el.readOnly) {
      const box = el.parentElement;
      const icon = box && box.querySelector('[class*="arrow" i],[class*="caret" i],[class*="dropdown" i],[class*="IconBtn" i],[class*="picker" i]');
      if (icon && !/calendar|date/i.test(`${icon.className} ${el.placeholder || ''}`)) return true;
    }
    return false;
  };
  // Instructions shown with the field's section ("enter NA if none").
  const notesFor = (section) => (sectionNotes[section] || []).join(' ').slice(0, 600) || null;

  // ---- collect fields
  const fields = [];
  let fi = 0;
  const seenRadioGroups = new Set();
  const controls = Array.from(document.querySelectorAll('input,select,textarea,[role="combobox"]:not(input):not(select),[contenteditable="true"]'));

  for (const el of controls) {
    if (skipProxy.has(el)) continue;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || (tag === 'input' ? 'text' : tag)).toLowerCase();
    if (['hidden', 'submit', 'button', 'image', 'reset', 'search'].includes(type)) continue;
    const isFile = type === 'file';
    const visible = isVisible(el) || proxyOf.has(el);
    // Custom-styled radios/checkboxes/file inputs are often visually hidden
    // with a visible label instead; keep them if their label is visible.
    const proxyVisible =
      !visible && ['radio', 'checkbox', 'file'].includes(type) && el.id && isVisible(document.querySelector(`label[for="${CSS.escape(el.id)}"]`));
    if (!visible && !proxyVisible && !isFile) continue;
    if (isFile && !visible && !proxyVisible && !el.closest('form')) continue;

    if (type === 'radio') {
      const groupName = el.name || `__radio_${fi}`;
      if (seenRadioGroups.has(groupName)) continue;
      seenRadioGroups.add(groupName);
      const radios = el.name ? Array.from(document.querySelectorAll(`input[type="radio"][name="${CSS.escape(el.name)}"]`)) : [el];
      const fieldset = el.closest('fieldset');
      const groupContainer = el.closest('[role="radiogroup"]') || fieldset || el.closest('.form-group,.field,.form-field,.form-row');
      let label = '';
      if (groupContainer) {
        const lg = groupContainer.querySelector('legend,.label,.field-label,.control-label,.group-label');
        if (groupContainer.getAttribute('aria-labelledby')) label = textOf(document.getElementById(groupContainer.getAttribute('aria-labelledby')));
        if (!label && groupContainer.getAttribute('aria-label')) label = clean(groupContainer.getAttribute('aria-label'));
        if (!label && lg) label = textOf(lg);
      }
      // Table layouts (SuccessFactors registration): label in the row's first cell
      if (!label) {
        const tr = el.closest('tr');
        if (tr && tr.cells && tr.cells.length > 1 && !tr.cells[0].contains(el)) label = textOf(tr.cells[0]);
      }
      // Div layouts: label element just before the group's container
      if (!label && groupContainer && groupContainer.previousElementSibling) {
        const t = textOf(groupContainer.previousElementSibling);
        if (t && t.length < 200) label = t;
      }
      if (!label) label = el.name || 'Choice';
      const opts = radios.map((r) => ({ label: labelFor(r) || r.value, value: r.value }));
      fi += 1;
      const id = stamp(el, 'f');
      radios.forEach((r) => r.setAttribute('data-jm-field', id));
      const checked = radios.find((r) => r.checked);
      fields.push({
        jmId: id,
        controlType: 'radio',
        label,
        name: el.name || null,
        htmlId: null,
        placeholder: null,
        required: radios.some((r) => r.required) || /\*/.test(label) ? true : usesStarMarkers ? false : null,
        options: opts,
        value: checked ? labelFor(checked) || checked.value : null,
        section: sectionOf.get(el) || 'General',
        hint: groupContainer ? describedBy(groupContainer) || null : null,
        sectionNote: notesFor(sectionOf.get(el) || 'General'),
        error: null,
        disabled: radios.every((r) => r.disabled),
        cssPath: cssPath(el),
      });
      continue;
    }

    const label = labelFor(el);
    let controlType = type;
    if (tag === 'select') controlType = el.multiple ? 'multiselect' : 'select';
    else if (tag === 'textarea') controlType = 'textarea';
    else if (el.getAttribute('role') === 'combobox' && tag !== 'input') controlType = 'combobox';
    else if (el.getAttribute('contenteditable') === 'true') controlType = 'contenteditable';
    else if (tag === 'input' && ['text', 'search'].includes(type) && !el.getAttribute('list') && dropdownLike(el)) controlType = 'combobox';
    // \bdate\b so "Candidate Full Name" is not mistaken for a date field
    else if (type === 'text' && /\bdate\b|dd\/mm|mm\/dd|yyyy/i.test(`${label} ${el.placeholder || ''}`)) controlType = 'date-text';

    let options = [];
    if (tag === 'select') {
      options = Array.from(el.options)
        // Placeholder entries ("No Selection", "- Select -") are not real options.
        .filter((o) => !(o.value === '' && (o.index === 0 || /^(no selection|none selected|select|choose|--|please|-)/i.test(clean(o.text)))))
        .filter((o) => clean(o.text) !== '' || o.value !== '')
        .map((o) => ({ label: clean(o.text), value: o.value }));
    } else if (el.getAttribute('list')) {
      const dl = document.getElementById(el.getAttribute('list'));
      if (dl) options = Array.from(dl.options).map((o) => ({ label: clean(o.label || o.value), value: o.value }));
    } else if (controlType === 'combobox') {
      options = optionsInPage(el);
    }

    let value = null;
    if (type === 'checkbox') value = el.checked ? 'true' : 'false';
    else if (type === 'file') value = el.files && el.files.length ? Array.from(el.files).map((f) => f.name).join(', ') : null;
    else if (tag === 'select') value = el.selectedIndex >= 0 && el.value !== '' ? clean(el.options[el.selectedIndex].text) : null;
    else if (controlType === 'contenteditable') value = textOf(el) || null;
    else if (controlType === 'combobox' && tag !== 'input') {
      const inner = el.querySelector('input');
      const shown = inner ? inner.value : clean(el.getAttribute('aria-valuetext') || textOf(el));
      value = shown && !PLACEHOLDER_OPTION.test(shown) ? shown : null;
    } else value = el.value === '' ? null : el.value;

    fi += 1;
    const id = stamp(el, 'f');
    // Nearby help text (e.g. the password rules list, "Max 2MB")
    const container = el.closest('.form-group,.field,.form-field,.form-row');
    let hint = describedBy(el) || null;
    if (!hint && container) {
      const h = container.querySelector('.hint,.help,.help-text,.helptext,small,.note,.instructions');
      if (h && h !== el) hint = textOf(h).slice(0, 600) || null;
    }

    fields.push({
      jmId: id,
      controlType,
      label: label || el.name || el.id || 'Unlabelled field',
      name: el.name || null,
      htmlId: el.id || null,
      placeholder: el.getAttribute('placeholder') || null,
      autocomplete: el.getAttribute('autocomplete') || null,
      required: requiredFlag(el, rawLabelText(el)),
      options,
      value,
      section: sectionOf.get(el) || 'General',
      hint,
      error: fieldErrorFor(el),
      // a read-only input that opens a list is a dropdown, not a locked field
      disabled: el.disabled || (el.readOnly && controlType !== 'combobox') || false,
      accept: el.getAttribute('accept') || null,
      multiple: !!el.multiple,
      minLength: el.minLength > 0 ? el.minLength : null,
      maxLength: el.maxLength > 0 ? el.maxLength : null,
      pattern: el.getAttribute('pattern') || null,
      hiddenControl: !isVisible(el),
      // a dropdown whose choices only appear once it is opened
      optionsUnknown: controlType === 'combobox' && options.length === 0,
      freeText: controlType === 'combobox' && tag === 'input' && !el.readOnly && Boolean(el.getAttribute('aria-autocomplete')),
      sectionNote: notesFor(sectionOf.get(el) || 'General'),
      cssPath: cssPath(el),
    });
  }

  // ---- buttons and links that act like buttons
  const buttons = [];
  let bi = 0;
  document.querySelectorAll('button,input[type="submit"],input[type="button"],a,[role="button"]').forEach((el) => {
    if (!isVisible(el)) return;
    const text = clean(el.tagName === 'INPUT' ? el.value : textOf(el) || el.getAttribute('aria-label') || el.getAttribute('title') || '');
    if (!text || text.length > 80) return;
    const tag = el.tagName.toLowerCase();
    const isLink = tag === 'a' && el.getAttribute('role') !== 'button';
    const type = (el.getAttribute('type') || (tag === 'button' ? 'submit' : '')).toLowerCase();
    bi += 1;
    const id = stamp(el, 'b');
    buttons.push({
      jmId: id,
      text,
      tag,
      isLink,
      href: isLink ? el.getAttribute('href') : null,
      type,
      section: sectionOf.get(el) || 'General',
      disabled: !!el.disabled || el.getAttribute('aria-disabled') === 'true',
      inForm: !!el.closest('form'),
    });
  });

  // ---- page-level error messages
  const errors = [];
  document.querySelectorAll('[role="alert"],.alert-danger,.alert-error,.error-summary,.form-error,.error-message,.errors').forEach((e) => {
    if (isVisible(e) && textOf(e)) errors.push(textOf(e).slice(0, 300));
  });

  // ---- signals for challenge detection (no interaction, read-only)
  const challenge = {
    recaptchaWidget: !!document.querySelector('.g-recaptcha,[data-sitekey].g-recaptcha,iframe[src*="recaptcha/api2/anchor"],iframe[src*="recaptcha/enterprise/anchor"]'),
    recaptchaChallengeFrame: Array.from(document.querySelectorAll('iframe[src*="recaptcha/api2/bframe"],iframe[src*="recaptcha/enterprise/bframe"]')).some(isVisible),
    recaptchaBadgeOnly: !!document.querySelector('.grecaptcha-badge') && !document.querySelector('.g-recaptcha:not(.grecaptcha-badge)'),
    hcaptchaWidget: !!document.querySelector('.h-captcha,iframe[src*="hcaptcha.com"]'),
    turnstileWidget: !!document.querySelector('.cf-turnstile,iframe[src*="challenges.cloudflare.com"]'),
    cloudflareInterstitial: !!document.querySelector('#challenge-form,#cf-challenge-running,.cf-browser-verification,#challenge-stage'),
    genericCaptchaImage: Array.from(document.querySelectorAll('img')).some((img) => isVisible(img) && /captcha/i.test(`${img.alt} ${img.src} ${img.id} ${img.className}`)),
    otpInput: Array.from(document.querySelectorAll('input')).some(
      (i) => isVisible(i) && (i.autocomplete === 'one-time-code' || /\b(otp|one[- ]time|verification code|security code|passcode)\b/i.test(`${labelFor(i)} ${i.name} ${i.id} ${i.placeholder}`))
    ),
  };

  const bodyText = clean(document.body ? document.body.innerText : '').slice(0, MAX_TEXT);
  const passwordCount = fields.filter((f) => f.controlType === 'password').length;

  return {
    url: location.href,
    title: document.title,
    text: bodyText,
    headings,
    sectionNotes,
    fields,
    buttons,
    errors: [...new Set(errors)].slice(0, 20),
    challenge,
    passwordCount,
    usesStarMarkers,
    formCount: document.querySelectorAll('form').length,
  };
}

module.exports = { inspectPageInBrowser };
