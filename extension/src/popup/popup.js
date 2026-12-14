// The toolbar popup: Start automation and Store new field values to memory
// for the tab you are on.
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

async function currentTab() {
  if (params.get('tabId')) return chrome.tabs.get(Number(params.get('tabId')));
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function message(text, tone = '') {
  const m = $('msg');
  m.hidden = !text;
  m.className = `msg ${tone}`;
  m.textContent = text || '';
}

function showCounts(t) {
  if (!t) return;
  $('result').hidden = false;
  $('cFilled').textContent = t.filled || 0;
  $('cRequired').textContent = t.required || 0;
  $('cOptional').textContent = t.optional || 0;
  $('cUser').textContent = t.user || 0;
}

function busy(on) {
  $('start').disabled = on;
  $('store').disabled = on;
}

async function refreshMemoryCount() {
  const { memory } = await chrome.storage.local.get('memory');
  $('memCount').textContent = Array.isArray(memory) ? memory.length : 0;
}

async function init() {
  const tab = await currentTab();
  let host = '';
  try {
    host = new URL(tab.url).hostname;
  } catch {
    host = '';
  }
  $('site').textContent = host || 'This page';
  const { profile } = await chrome.storage.local.get('profile');
  const p = profile || {};
  $('noProfile').hidden = Boolean((p.personal && (p.personal.firstName || p.personal.fullLegalName)) || (p.contact && p.contact.email));
  await refreshMemoryCount();
  const key = `last:${tab.id}`;
  const last = (await chrome.storage.session.get(key).catch(() => ({})))[key];
  if (last && last.host === host) {
    showCounts(last.totals);
    if (last.company) $('company').textContent = last.company;
  }

  const open = (hash) => {
    chrome.tabs.create({ url: chrome.runtime.getURL(`options/options.html${hash || ''}`) });
    window.close();
  };
  $('openProfile').onclick = () => open('');
  $('setup').onclick = () => open('');
  $('openMemory').onclick = () => open('#memory');

  $('start').onclick = async () => {
    busy(true);
    message('Filling the form…');
    const r = await chrome.runtime.sendMessage({ type: 'jm-start', tabId: tab.id });
    busy(false);
    if (!r || !r.ok) return message((r && r.error) || 'Something went wrong.', 'err');
    showCounts(r.totals);
    if (r.company) $('company').textContent = r.company;
    await refreshMemoryCount();
    if (!r.fields) return message('No form fields found on this page.', 'warn');
    const t = r.totals || {};
    if (t.required) message(`${t.required} required field${t.required === 1 ? '' : 's'} need${t.required === 1 ? 's' : ''} you — marked red on the page.`, 'warn');
    else message('Done. Review the form, then press the site’s Submit button.', 'ok');
  };

  $('store').onclick = async () => {
    busy(true);
    message('Saving your answers…');
    const r = await chrome.runtime.sendMessage({ type: 'jm-store', tabId: tab.id });
    busy(false);
    if (!r || !r.ok) return message((r && r.error) || 'Something went wrong.', 'err');
    await refreshMemoryCount();
    message(r.text, r.saved ? 'ok' : 'warn');
  };
}

init().catch((e) => message(String((e && e.message) || e), 'err'));
