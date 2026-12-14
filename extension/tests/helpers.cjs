// Test helpers: the mock career portal, the React fixture page and a Chrome
// with the unpacked extension (dist/) loaded. Fictional data only.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const esbuild = require('esbuild');

const ROOT = path.resolve(__dirname, '..', '..');
const { chromium } = require(path.join(ROOT, 'backend', 'node_modules', 'playwright'));
const { start: startPortal } = require(path.join(ROOT, 'mock-portal', 'server'));
const { PROFILE, samplePdf } = require(path.join(ROOT, 'backend', 'tests', 'helpers', 'fixtures'));

const DIST = path.join(__dirname, '..', 'dist');

const TEST_PROFILE = {
  ...PROFILE,
  contact: { ...PROFILE.contact, email: 'asha.verma@example.com', linkedinUrl: 'https://www.linkedin.com/in/asha-verma-example', githubUrl: 'https://github.com/asha-verma-example', portfolioUrl: 'https://asha.example.dev' },
  address: { ...PROFILE.address, line1: '12 Example Lane' },
  education: { college: 'Example Institute of Technology', degree: 'B.Tech', branch: 'Information Technology', cgpa: '8.6', graduationDate: '2027-05', class12: '92%', class10: '95%' },
  skills: ['Node.js', 'Express', 'MongoDB', 'React'],
};
TEST_PROFILE.address.city = 'Vellore';
TEST_PROFILE.address.state = 'Tamil Nadu';

function resumeDoc() {
  const buf = samplePdf();
  return { name: 'Asha_Verma_Resume.pdf', mimeType: 'application/pdf', size: buf.length, dataBase64: buf.toString('base64') };
}

async function fixtureServer() {
  const out = await esbuild.build({
    entryPoints: [path.join(__dirname, 'fixtures', 'quick-apply.jsx')],
    bundle: true,
    write: false,
    format: 'iife',
    jsx: 'automatic',
    nodePaths: [path.join(ROOT, 'frontend', 'node_modules')],
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'silent',
  });
  const js = out.outputFiles[0].text;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Apply — Acme Robotics</title>
<meta property="og:site_name" content="Acme Robotics">
<style>body{font-family:sans-serif;max-width:760px;margin:20px auto}.field{margin:10px 0;display:flex;flex-direction:column;gap:4px}input,select,textarea{padding:6px;font:inherit}</style>
</head><body><div id="root"></div><script src="/app.js"></script></body></html>`;
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/embed?')) {
      // A careers page that shows the application form from another origin in an iframe.
      const src = new URL(req.url, 'http://x').searchParams.get('src');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><html><head><meta charset="utf-8"><title>Careers — Acme Robotics</title></head><body><h1>Apply</h1><iframe id="form" src="${src.replace(/"/g, '')}" style="width:900px;height:700px"></iframe></body></html>`);
    }
    if (req.url.startsWith('/app.js')) {
      res.writeHead(200, { 'content-type': 'text/javascript' });
      return res.end(js);
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(html);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

// Create a portal account the way a person would (register → passcode).
async function portalSession(baseUrl) {
  const first = await fetch(`${baseUrl}/careers/register`);
  const sid = (first.headers.get('set-cookie') || '').match(/mp_sid=([a-f0-9]+)/)[1];
  const cookie = `mp_sid=${sid}`;
  const form = (o) => new URLSearchParams(o).toString();
  const email = `asha.${Date.now()}@example.com`;
  const headers = { cookie, 'content-type': 'application/x-www-form-urlencoded' };
  await fetch(`${baseUrl}/careers/register`, {
    method: 'POST',
    headers,
    body: form({ email, emailConfirm: email, password: 'Example#Pass1', passwordConfirm: 'Example#Pass1', firstName: 'Asha', lastName: 'Verma', countryCode: '+91', phone: '9000000001', residence: 'India', visibility: 'public', termsAccepted: 'yes' }),
  });
  const state = await (await fetch(`${baseUrl}/__test/state`)).json();
  const mail = [...state.inbox].reverse().find((m) => m.to === email);
  await fetch(`${baseUrl}/careers/register/verify`, { method: 'POST', headers, body: form({ email, passcode: mail.passcode }), redirect: 'manual' });
  return { sid, email };
}

async function launchWithExtension() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jm-ext-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
    headless: true,
    viewport: { width: 1280, height: 900 },
    args: ['--headless=new', `--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, '--no-first-run'],
  });
  let sw = context.serviceWorkers()[0];
  if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
  const extensionId = new URL(sw.url()).host;
  // The options page opens on install; close it.
  await new Promise((r) => setTimeout(r, 500));
  for (const p of context.pages()) if (p.url().startsWith('chrome-extension://')) await p.close();
  return { context, sw, extensionId, userDataDir };
}

const storage = {
  set: (sw, data) => sw.evaluate((d) => chrome.storage.local.set(d), data),
  get: (sw, keys) => sw.evaluate((k) => chrome.storage.local.get(k), keys),
};

async function tabId(sw, url) {
  return sw.evaluate(async (u) => {
    const tabs = await chrome.tabs.query({});
    const t = tabs.find((x) => x.url && x.url.startsWith(u));
    return t ? t.id : null;
  }, url);
}

async function startOn(sw, page) {
  const id = await tabId(sw, page.url());
  return sw.evaluate((i) => globalThis.JM.start(i), id);
}

async function storeOn(sw, page) {
  const id = await tabId(sw, page.url());
  return sw.evaluate((i) => globalThis.JM.store(i), id);
}

const markOf = (page, selector) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    const holder = el && (el.closest('[data-jm-mark]') || el.querySelector('[data-jm-mark]'));
    return holder ? holder.getAttribute('data-jm-mark') : null;
  }, selector);

module.exports = { ROOT, DIST, TEST_PROFILE, resumeDoc, fixtureServer, portalSession, startPortal, launchWithExtension, storage, tabId, startOn, storeOn, markOf };
