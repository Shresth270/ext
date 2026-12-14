// Content script: runs in the job site's page (and in each embedded form
// frame) only when you press Start automation or Store. It
//   1. reads every form control with the website's page inspector,
//   2. maps each one to your profile or your remembered answers,
//   3. fills what it can (sensitive details too, unless you turned that off),
//   4. marks what is left: red = required and empty, yellow = optional and
//      empty; green = filled by the bot, blue = filled or changed by you,
//   5. on Store, sends the values you typed to the background worker, which
//      saves them as memory for similar questions later.
// It never presses Submit and never ticks declarations or consent boxes.
const engine = require('../engine/engine');
const dom = require('./dom');
const { createBar } = require('./bar');
const { companyFromPage } = require('../shared/company');
const { forMatching, storable, CONSENT_RE, SECRET_RE } = require('../shared/memoryStore');

const CHALLENGE_FRAME_RE = /(recaptcha|hcaptcha\.com|challenges\.cloudflare\.com|arkoselabs|funcaptcha)/i;
// Embedded widgets that are never an application form: ads, chat, video,
// payments, cookie banners. Their frames are left alone.
const WIDGET_FRAME_RE = /(doubleclick|googlesyndication|googleadservices|adservice|facebook\.com|fbcdn|twitter\.com|platform\.x\.com|youtube(-nocookie)?\.com|vimeo|intercom|drift\.com|zendesk|zopim|hubspot|hs-scripts|tawk\.to|crisp\.chat|livechat|freshchat|olark|tidio|disqus|stripe\.com|paypal|razorpay|onetrust|cookielaw|trustarc|cookiebot|usercentrics|qualtrics|hotjar|google\.com\/maps)/i;
const MIN_FIELDS_IN_FRAME = 3;
const MAX_PROBES = 25;

function createAgent() {
  const isTop = window === window.top;
  const recs = new Map(); // data-jm-field id -> what we know about that field
  let payload = null; // profile, memory, settings, documents, company
  let run = 0;
  let filling = false;
  let probes = 0;
  let bar = null;
  let changeTimer = null;
  let nextIdx = -1;
  let lastCollected = [];
  const frameCounts = {}; // frameId -> counts (top frame only)

  const send = (msg) => {
    try {
      chrome.runtime.sendMessage(msg, () => void chrome.runtime.lastError);
    } catch {
      /* extension reloaded */
    }
  };

  // In an embedded frame, only an application form counts, not a newsletter
  // box, a chat widget or an ad.
  function frameIsForm() {
    if (isTop) return true;
    if (CHALLENGE_FRAME_RE.test(location.href) || WIDGET_FRAME_RE.test(location.href)) return false;
    const n = scan().fields.filter((f) => !f.disabled && !['password', 'checkbox'].includes(f.controlType)).length;
    return n >= MIN_FIELDS_IN_FRAME;
  }

  function scan() {
    const raw = engine.inspectPageInBrowser({ stamp: true });
    return { raw, fields: engine.finalizeFields(raw.fields) };
  }

  function documentsCtx(docs) {
    const d = (doc, id, label) =>
      doc && doc.dataBase64
        ? { _id: id, label, originalName: doc.name, extension: `.${String(doc.name).split('.').pop().toLowerCase()}`, mimeType: doc.mimeType || '', filePath: null }
        : null;
    return { resume: d(docs && docs.resume, 'resume', 'Resume'), coverLetter: d(docs && docs.coverLetter, 'coverLetter', 'Cover letter'), additional: [] };
  }

  function buildCtx(raw) {
    const settings = payload.settings || {};
    return {
      phase: 'APPLICATION',
      adapter: engine.resolveAdapter('auto', { host: payload.host || location.hostname, text: payload.text || raw.text }),
      memory: forMatching(payload.memory),
      companyName: payload.companyName || null,
      autopilot: { fillSensitive: settings.fillSensitive !== false, authorizeSubmission: false },
      relativesDecision: settings.relatives === 'ask' ? null : { hasRelative: false, relatives: [] },
      sectionNotes: raw.sectionNotes,
      accountEmail: (payload.profile && payload.profile.contact && payload.profile.contact.email) || null,
      documents: documentsCtx(payload.docs),
    };
  }

  // What the bot may put in a field. Declarations, consent boxes and
  // anything that still needs your confirmation are left for you.
  function planFor(field, mapping) {
    if (!mapping.fill) return null;
    if (mapping.isDeclaration) return null;
    if (field.controlType === 'checkbox' && mapping.fill.kind === 'check' && mapping.fill.checked && CONSENT_RE.test(field.label)) return null;
    if (mapping.plan === 'FILL') return mapping.fill;
    // e.g. experience converted from months: filled, and you check it
    if (mapping.plan === 'CONFIRM' && !/^Sensitive personal detail/.test(mapping.reason || '')) return mapping.fill;
    return null;
  }

  async function fillPass(used) {
    const { raw, fields } = scan();
    const fresh = fields.filter((f) => {
      const r = recs.get(f.jmId);
      return !r || r.run !== run;
    });
    if (!fresh.length) return { fresh: 0, filled: 0 };

    // Dropdowns that only show their choices when opened.
    for (const f of fresh) {
      const known = recs.get(f.jmId);
      if (known && known.options) {
        f.options = known.options;
        f.optionsUnknown = false;
        continue;
      }
      if (probes >= MAX_PROBES) continue;
      if (f.controlType === 'combobox' && f.optionsUnknown && !f.freeText && !f.disabled && dom.isEmpty(f, f.value)) {
        probes += 1;
        filling = true;
        const opts = await dom.probeOptions(f).catch(() => null);
        filling = false;
        if (opts) {
          f.options = opts;
          f.optionsUnknown = false;
        }
      }
    }

    const mapped = engine.mapFields(fields, payload.profile || {}, buildCtx(raw));
    let filled = 0;
    filling = true;
    try {
      for (const { field, mapping } of mapped) {
        const prev = recs.get(field.jmId);
        if (prev && prev.run === run) continue;
        const current = dom.readValue(field);
        const rec = {
          field,
          mapping,
          run,
          options: field.options && field.options.length && field.controlType === 'combobox' ? field.options : prev && prev.options,
          filledByBot: prev ? prev.filledByBot : false,
          botValue: prev ? prev.botValue : null,
          fromMemory: prev ? prev.fromMemory : false,
          prefilled: prev ? prev.prefilled : !dom.isEmpty(field, current),
          initial: prev ? prev.initial : current,
          touched: prev ? prev.touched : false,
          stored: prev ? prev.stored : false,
          storedValue: prev ? prev.storedValue : null,
          target: prev ? prev.target : null,
          mark: prev ? prev.mark : null,
          error: null,
          note: null,
        };
        recs.set(field.jmId, rec);
        if (field.disabled) continue;
        if (field.controlType === 'password' || SECRET_RE.test(`${field.label} ${field.name || ''} ${field.autocomplete || ''}`)) {
          rec.note = 'Enter this yourself';
          continue;
        }
        if (!dom.isEmpty(field, current)) continue; // keep what is already there
        if (prev && prev.filledByBot && prev.touched) continue; // you cleared it
        const fill = planFor(field, mapping);
        if (!fill) continue;
        try {
          const back = await dom.fillField(field, fill, payload.docs);
          rec.filledByBot = true;
          rec.botValue = back;
          rec.fromMemory = Boolean(mapping.fromMemory);
          if (mapping.plan === 'CONFIRM') rec.note = `Check this: ${mapping.reason}`;
          if (mapping.fromMemory && mapping.memoryId) used.add(mapping.memoryId);
          filled += 1;
        } catch (e) {
          rec.error = (e && e.message) || String(e);
        }
      }
    } finally {
      filling = false;
    }
    return { fresh: fresh.length, filled };
  }

  // ---------------------------------------------------------------- marks
  function setMark(rec, mark) {
    const target = mark ? dom.markTarget(rec.field) : rec.target;
    if (rec.target && rec.target !== target) rec.target.removeAttribute('data-jm-mark');
    rec.target = target;
    rec.mark = mark;
    if (!target) return;
    if (mark) target.setAttribute('data-jm-mark', mark);
    else target.removeAttribute('data-jm-mark');
  }

  function markFor(rec, v) {
    const f = rec.field;
    if (f.disabled) return null;
    const showBot = !payload || !payload.settings || payload.settings.markFilled !== false;
    if (dom.isEmpty(f, v)) {
      if (rec.filledByBot && dom.sameText(v, rec.botValue)) return null; // an opt-in the bot left unticked
      if (f.required === true) return 'req';
      // Optional and not applicable to you (e.g. disability details when you have none).
      if (rec.mapping && rec.mapping.status === 'OPTIONAL_NOT_FILLED' && /^Not applicable/.test(rec.mapping.reason || '')) return null;
      return 'opt';
    }
    if (rec.stored && dom.sameText(v, rec.storedValue)) return 'saved';
    if (rec.filledByBot && dom.sameText(v, rec.botValue)) return showBot ? 'bot' : null;
    if (rec.prefilled && dom.sameText(v, rec.initial)) return null;
    return 'user';
  }

  function refreshMarks() {
    for (const rec of recs.values()) {
      const v = dom.readValue(rec.field);
      rec.gone = v === undefined;
      setMark(rec, rec.gone ? null : markFor(rec, v));
    }
    report();
  }

  function counts() {
    const c = { filled: 0, fromMemory: 0, required: 0, optional: 0, user: 0, declarations: 0, failed: 0 };
    for (const r of recs.values()) {
      if (r.gone) continue;
      if (r.mark === 'bot') {
        c.filled += 1;
        if (r.fromMemory) c.fromMemory += 1;
      } else if (r.mark === 'req') c.required += 1;
      else if (r.mark === 'opt') c.optional += 1;
      else if (r.mark === 'user' || r.mark === 'saved') c.user += 1;
      if ((r.mark === 'req' || r.mark === 'opt') && r.mapping && r.mapping.isDeclaration) c.declarations += 1;
      if (r.error && (r.mark === 'req' || r.mark === 'opt')) c.failed += 1;
    }
    return c;
  }

  function report() {
    const c = counts();
    if (isTop) {
      frameCounts[0] = c;
      renderCounts();
    } else send({ type: 'jm-frame-counts', counts: c });
  }

  function total() {
    const sum = { filled: 0, fromMemory: 0, required: 0, optional: 0, user: 0, declarations: 0, failed: 0 };
    for (const c of Object.values(frameCounts)) for (const k of Object.keys(sum)) sum[k] += c[k] || 0;
    return sum;
  }

  function renderCounts() {
    if (bar) bar.setCounts(total());
  }

  // ---------------------------------------------------------------- bar
  function reasonOf(r) {
    const m = r.mapping || {};
    if (r.error) return `Couldn't fill it: ${r.error}.`;
    if (m.isDeclaration || (r.field.controlType === 'checkbox' && CONSENT_RE.test(r.field.label))) return 'Declaration — read it and tick it yourself.';
    if (r.note) return r.note;
    if (m.learnable || !m.profileKey) return 'New question — fill it, then press "Store new field values to memory".';
    if (m.reason) return m.reason.replace(/ Answer it once.*$/, '');
    return 'Not in your profile yet.';
  }

  function ensureBar() {
    if (!isTop) return null;
    if (bar && bar.host.isConnected) return bar;
    bar = createBar({
      onStart: () => {
        bar.busy(true);
        bar.message('Filling…');
        send({ type: 'jm-start' });
        setTimeout(() => bar && bar.busy(false), 1500);
      },
      onStore: () => {
        bar.busy(true);
        bar.message('Saving your answers…');
        send({ type: 'jm-store' });
        setTimeout(() => bar && bar.busy(false), 1500);
      },
      onNext: nextEmpty,
      onClose: () => {
        bar.remove();
        bar = null;
        for (const r of recs.values()) setMark(r, null);
      },
    });
    renderCounts();
    return bar;
  }

  function nextEmpty() {
    const live = [...recs.values()].filter((r) => !r.gone);
    const list = live.filter((r) => r.mark === 'req').concat(live.filter((r) => r.mark === 'opt'));
    if (!list.length) {
      const others = total().required + total().optional - counts().required - counts().optional;
      bar.message(others > 0 ? `No empty fields left here; ${others} more in the embedded form below.` : 'No empty fields left on this page.', 'ok');
      return;
    }
    nextIdx = (nextIdx + 1) % list.length;
    const r = list[nextIdx];
    const target = r.target || dom.markTarget(r.field) || dom.elOf(r.field);
    if (target) {
      target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      target.setAttribute('data-jm-focus', '1');
      setTimeout(() => target.removeAttribute('data-jm-focus'), 1600);
    }
    const el = dom.elOf(r.field);
    try {
      if (el && r.field.controlType !== 'file') el.focus({ preventScroll: true });
    } catch {
      /* not focusable */
    }
    bar.message(`${r.mark === 'req' ? 'Required' : 'Optional'}: “${r.field.label}”. ${reasonOf(r)}`, r.mark === 'req' ? 'err' : 'warn');
  }

  // ---------------------------------------------------------------- your edits
  function onUserChange(e) {
    if (filling) return;
    const t = e.target;
    if (!t || !t.closest || t.closest('[data-jm-ui]')) return;
    if (e.type !== 'click') {
      const holder = t.closest('[data-jm-field]');
      if (holder) {
        const rec = recs.get(holder.getAttribute('data-jm-field'));
        if (rec) rec.touched = true;
      }
    } else if (!payload) return;
    // Answers can reveal follow-up questions, and clicks can open a
    // collapsed section or add a block ("Add work experience"): new fields
    // are filled as soon as they appear.
    clearTimeout(changeTimer);
    changeTimer = setTimeout(async () => {
      if (filling) return;
      if (payload) {
        // Questions your answer revealed are filled straight away.
        const used = new Set();
        await fillPass(used).catch(() => null);
        if (used.size) send({ type: 'jm-memory-used', ids: [...used] });
      }
      refreshMarks();
    }, 600);
  }

  let listening = false;
  function listen() {
    if (listening) return;
    listening = true;
    document.addEventListener('input', onUserChange, true);
    document.addEventListener('change', onUserChange, true);
    document.addEventListener('click', onUserChange, true);
    if (isTop) {
      chrome.runtime.onMessage.addListener((msg) => {
        if (msg && msg.type === 'jm-frame-counts' && typeof msg.frameId === 'number') {
          frameCounts[msg.frameId] = msg.counts;
          renderCounts();
        }
        if (msg && msg.type === 'jm-bar-message' && bar) {
          bar.busy(false);
          bar.message(msg.text, msg.tone || '');
        }
      });
    }
  }

  // ---------------------------------------------------------------- API used by the background worker
  return {
    // False once the extension was reloaded or updated: a fresh agent takes over.
    alive() {
      try {
        return Boolean(chrome.runtime && chrome.runtime.id);
      } catch {
        return false;
      }
    },

    dispose() {
      document.removeEventListener('input', onUserChange, true);
      document.removeEventListener('change', onUserChange, true);
      document.removeEventListener('click', onUserChange, true);
      clearTimeout(changeTimer);
      if (bar) bar.remove();
      for (const r of recs.values()) if (r.target) r.target.removeAttribute('data-jm-mark');
      recs.clear();
    },

    pageInfo() {
      const text = ((document.body && document.body.innerText) || '').slice(0, 5000);
      const adapter = engine.resolveAdapter('auto', { host: location.hostname, text });
      return { host: location.hostname, url: location.href, title: document.title, companyName: companyFromPage(document, location.href, adapter), text: text.slice(0, 3000) };
    },

    async start(p) {
      if (CHALLENGE_FRAME_RE.test(location.href)) return null;
      if (!frameIsForm()) return null;
      payload = p;
      run += 1;
      listen();
      const used = new Set();
      let filled = 0;
      for (let pass = 0; pass < 3; pass += 1) {
        const r = await fillPass(used);
        if (!r.fresh) break;
        filled += r.filled;
        await dom.sleep(450); // let the site reveal follow-up questions
      }
      refreshMarks();
      return { ...counts(), filledNow: filled, fields: recs.size, usedMemoryIds: [...used], url: location.href };
    },

    showSummary(summary) {
      if (!isTop) return;
      listen();
      for (const [id, c] of Object.entries(summary.frames || {})) frameCounts[id] = c;
      ensureBar();
      renderCounts();
      const t = total();
      if (!summary.fields) {
        bar.message('No form fields found on this page. Open the application form and press Start automation again.', 'warn');
        return;
      }
      const parts = [`Filled ${t.filled} field${t.filled === 1 ? '' : 's'}${t.fromMemory ? ` (${t.fromMemory} from memory)` : ''}.`];
      if (t.required) parts.push(`${t.required} required field${t.required === 1 ? '' : 's'} need${t.required === 1 ? 's' : ''} you (red).`);
      if (t.optional) parts.push(`${t.optional} optional field${t.optional === 1 ? ' is' : 's are'} empty (yellow).`);
      if (t.required || t.optional) parts.push('Fill them, then press "Store new field values to memory".');
      else parts.push('Review everything, then press the site’s Submit button.');
      bar.message(parts.join(' '), t.required ? 'warn' : 'ok');
    },

    // Values you typed (or changed) since the bot filled the page.
    collect() {
      if (!frameIsForm()) return { entries: [], profileChanged: 0 };
      const { fields } = scan();
      for (const f of fields) {
        if (recs.has(f.jmId)) continue;
        // A field the bot never processed: anything in it came from you.
        recs.set(f.jmId, { field: f, mapping: null, run: -1, filledByBot: false, botValue: null, prefilled: false, initial: null, touched: true, stored: false, storedValue: null, target: null, mark: null });
      }
      const entries = [];
      let profileChanged = 0;
      lastCollected = [];
      for (const rec of recs.values()) {
        const v = dom.readValue(rec.field);
        if (v === undefined || dom.isEmpty(rec.field, v)) continue;
        const m = rec.mapping || {};
        const yours = rec.filledByBot ? !dom.sameText(v, rec.botValue) : rec.prefilled ? !dom.sameText(v, rec.initial) : true;
        if (!yours) continue;
        if (rec.stored && dom.sameText(v, rec.storedValue)) continue;
        if (!storable({ label: rec.field.label, controlType: rec.field.controlType, profileKey: m.profileKey, isDeclaration: m.isDeclaration, group: m.group })) continue;
        if (rec.filledByBot && !rec.fromMemory && m.profileKey) {
          profileChanged += 1; // comes from your profile: change it there
          continue;
        }
        entries.push({
          label: rec.field.label,
          sectionBase: rec.field.sectionBase,
          profileKey: m.profileKey || null,
          controlType: rec.field.controlType,
          value: v,
          companyName: (payload && payload.companyName) || null,
          host: location.hostname,
        });
        lastCollected.push({ rec, value: v });
      }
      return { entries, profileChanged };
    },

    afterStore({ memory }) {
      if (payload) payload.memory = memory;
      for (const { rec, value } of lastCollected) {
        rec.stored = true;
        rec.storedValue = value;
      }
      lastCollected = [];
      refreshMarks();
    },

    message(text, tone) {
      if (!isTop) return;
      ensureBar();
      bar.busy(false);
      bar.message(text, tone);
    },
  };
}

if (window.__jm && !window.__jm.alive()) {
  try {
    window.__jm.dispose();
  } catch {
    /* left over from an older version */
  }
  window.__jm = null;
}
if (!window.__jm) window.__jm = createAgent();
