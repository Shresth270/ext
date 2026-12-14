// Background service worker: runs Start automation and Store on the tab you
// are looking at, when you ask (popup button, the bar on the page, or the
// Alt+Shift+F shortcut). It injects the content script into the page and
// its form frames, hands it your profile and memory, and saves the answers
// it collects. It never submits anything.
const { loadAll, profileFilled } = require('./shared/storage');
const { upsertAll, markUsed } = require('./shared/memoryStore');

const BLOCKED_URL = /^(chrome|edge|about|chrome-extension|devtools|view-source):|^https:\/\/chrome\.google\.com\/webstore|^https:\/\/chromewebstore\.google\.com/;

class UserError extends Error {}

async function tabInfo(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (!tab || !tab.url || BLOCKED_URL.test(tab.url)) throw new UserError('Chrome does not let extensions work on this page. Open the job application form and try again.');
  return tab;
}

// Content script + marks in every frame of the tab (forms are often in an iframe).
async function inject(tabId) {
  try {
    await chrome.scripting.insertCSS({ target: { tabId, allFrames: true }, files: ['content/marks.css'] });
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content.js'] });
  } catch (e) {
    // A frame we may not touch: work in the main page only.
    await chrome.scripting.insertCSS({ target: { tabId }, files: ['content/marks.css'] }).catch(() => {});
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
  }
}

async function inFrames(tabId, func, args = [], frameIds = null) {
  const target = frameIds ? { tabId, frameIds } : { tabId, allFrames: true };
  try {
    return await chrome.scripting.executeScript({ target, func, args });
  } catch (e) {
    if (frameIds) throw e;
    return chrome.scripting.executeScript({ target: { tabId }, func, args });
  }
}

async function tellBar(tabId, text, tone = '') {
  await inFrames(tabId, (t, k) => window.__jm && window.__jm.message(t, k), [text, tone], [0]).catch(() => {});
}

async function saveLast(tabId, result) {
  await chrome.storage.session.set({ [`last:${tabId}`]: { ...result, at: Date.now() } }).catch(() => {});
}

async function start(tabId) {
  await tabInfo(tabId);
  const { profile, settings, memory, docs } = await loadAll();
  await inject(tabId);
  const [top] = await inFrames(tabId, () => (window.__jm ? window.__jm.pageInfo() : null), [], [0]);
  const info = (top && top.result) || {};
  const payload = { profile, settings, memory, docs, companyName: info.companyName || null, host: info.host, text: info.text };
  const results = await inFrames(tabId, async (p) => {
    try {
      return window.__jm ? await window.__jm.start(p) : null;
    } catch (e) {
      return { error: String((e && e.message) || e) };
    }
  }, [payload]);

  const frames = {};
  const used = [];
  let fields = 0;
  let filledNow = 0;
  const errors = [];
  for (const r of results) {
    const res = r && r.result;
    if (!res) continue;
    if (res.error) {
      errors.push(res.error);
      continue;
    }
    frames[r.frameId] = { filled: res.filled, fromMemory: res.fromMemory, required: res.required, optional: res.optional, user: res.user, declarations: res.declarations, failed: res.failed };
    used.push(...(res.usedMemoryIds || []));
    fields += res.fields || 0;
    filledNow += res.filledNow || 0;
  }
  if (used.length) await chrome.storage.local.set({ memory: markUsed(memory, used) });

  const totals = Object.values(frames).reduce((acc, c) => {
    for (const [k, v] of Object.entries(c)) acc[k] = (acc[k] || 0) + (v || 0);
    return acc;
  }, {});
  const summary = { ok: true, fields, filledNow, frames, totals, company: info.companyName || null, host: info.host || null, profileMissing: !profileFilled(profile), errors };
  await inFrames(tabId, (s) => window.__jm && window.__jm.showSummary(s), [summary], [0]).catch(() => {});
  await saveLast(tabId, summary);
  return summary;
}

async function store(tabId) {
  await tabInfo(tabId);
  await inject(tabId);
  const results = await inFrames(tabId, () => (window.__jm ? window.__jm.collect() : null));
  const entries = [];
  let profileChanged = 0;
  for (const r of results) {
    if (!r || !r.result) continue;
    entries.push(...r.result.entries);
    profileChanged += r.result.profileChanged || 0;
  }
  const { memory } = await loadAll();
  const { memory: next, added, updated } = upsertAll(memory, entries);
  if (entries.length) await chrome.storage.local.set({ memory: next });
  await inFrames(tabId, (m) => window.__jm && window.__jm.afterStore({ memory: m }), [next]).catch(() => {});

  let text;
  let tone = 'ok';
  if (!entries.length) {
    text = 'Nothing new to save. Fill the red / yellow fields first, then press Store.';
    tone = 'warn';
  } else {
    const bits = [];
    if (added) bits.push(`${added} new answer${added === 1 ? '' : 's'}`);
    if (updated) bits.push(`${updated} updated answer${updated === 1 ? '' : 's'}`);
    text = bits.length ? `Saved ${bits.join(' and ')} to memory. Similar questions will be filled automatically next time.` : 'These answers are already in memory.';
  }
  if (profileChanged) text += ` ${profileChanged} changed value${profileChanged === 1 ? '' : 's'} come${profileChanged === 1 ? 's' : ''} from your profile — update ${profileChanged === 1 ? 'it' : 'them'} on the profile page.`;
  await tellBar(tabId, text, tone);
  const result = { ok: true, saved: entries.length, added, updated, profileChanged, total: next.length, text };
  await saveLast(tabId, { ...(await chrome.storage.session.get(`last:${tabId}`).then((s) => s[`last:${tabId}`]).catch(() => ({}))), store: result });
  return result;
}

async function run(kind, tabId) {
  try {
    return kind === 'start' ? await start(tabId) : await store(tabId);
  } catch (e) {
    const text = e instanceof UserError ? e.message : `Something went wrong: ${(e && e.message) || e}`;
    if (!(e instanceof UserError)) await tellBar(tabId, text, 'err');
    return { ok: false, error: text };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return false;
  const tabId = typeof msg.tabId === 'number' ? msg.tabId : sender.tab && sender.tab.id;
  if (msg.type === 'jm-start' || msg.type === 'jm-store') {
    run(msg.type === 'jm-start' ? 'start' : 'store', tabId).then(sendResponse);
    return true;
  }
  if (msg.type === 'jm-frame-counts' && sender.tab) {
    chrome.tabs.sendMessage(sender.tab.id, { type: 'jm-frame-counts', frameId: sender.frameId, counts: msg.counts }, { frameId: 0 }).catch(() => {});
    return false;
  }
  if (msg.type === 'jm-memory-used') {
    loadAll()
      .then(({ memory }) => chrome.storage.local.set({ memory: markUsed(memory, msg.ids) }))
      .catch(() => {});
    return false;
  }
  return false;
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'start-automation' && tab && tab.id) run('start', tab.id);
  if (command === 'store-memory' && tab && tab.id) run('store', tab.id);
});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason === 'install') chrome.runtime.openOptionsPage();
});

// For the automated tests (and the console): JM.start(tabId), JM.store(tabId).
globalThis.JM = { start: (id) => run('start', id), store: (id) => run('store', id) };
