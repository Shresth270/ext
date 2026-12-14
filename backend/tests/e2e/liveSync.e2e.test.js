// End-to-end: the live browser tab stays in sync with the automated browser.
//
//  - A viewer can connect before the browser exists (the tab opens the moment
//    Start is pressed) and is attached as soon as it starts.
//  - Two viewers share one picture: input from one shows up in the other.
//  - Mouse press / release, typing (in order), paste, Ctrl+A and native
//    dropdowns all work through the view.
//  - A viewer stays connected when the browser closes, and is told so.
require('../helpers/env');
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const WebSocket = require('ws');
const { useTestDb, closeTestDb } = require('../helpers/db');
const { samplePdf, uploadFile, PROFILE } = require('../helpers/fixtures');
const mockPortal = require('../../../mock-portal/server');
const authService = require('../../services/auth/authService');
const profileService = require('../../services/profile/profileService');
const documentService = require('../../services/documents/documentService');
const history = require('../../services/application/applicationHistoryService');
const actions = require('../../services/application/applicationActionsService');
const workflow = require('../../services/application/applicationWorkflowService');
const sessionManager = require('../../services/browser/sessionManager');
const browserManager = require('../../services/browser/browserManager');
const liveStream = require('../../services/browser/liveStream');
const { issueTicket } = require('../../services/events/streamTicketService');
const { attachHandoffSocket } = require('../../ws/handoffSocket');
const { createApp } = require('../../app');
const { Application, User } = require('../../models');

let portal;
let api;
let wsBase;

// A test viewer: records every message, can wait for one matching a test.
function viewer(user, appId) {
  const { ticket } = issueTicket({ userId: user._id, purpose: 'handoff', applicationId: appId });
  const ws = new WebSocket(`${wsBase}/ws/handoff?ticket=${ticket}`);
  const v = { ws, messages: [], frames: 0, waiters: [] };
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    v.messages.push(m);
    if (m.type === 'frame') v.frames += 1;
    v.waiters = v.waiters.filter((w) => !(w.test(m) && (w.resolve(m), true)));
  });
  v.open = new Promise((r) => ws.on('open', r));
  v.next = (test, timeout = 20000) =>
    new Promise((resolve, reject) => {
      const hit = v.messages.find(test);
      if (hit) return resolve(hit);
      const t = setTimeout(() => reject(new Error('timed out waiting for a live message')), timeout);
      v.waiters.push({ test, resolve: (m) => (clearTimeout(t), resolve(m)) });
    });
  v.send = (msg) => ws.send(JSON.stringify(msg));
  v.close = () => ws.close();
  return v;
}
const center = async (page, sel) => {
  const b = await page.locator(sel).boundingBox();
  return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
};
const until = async (fn, ms = 10000) => {
  const end = Date.now() + ms;
  for (;;) {
    if (await fn()) return true;
    if (Date.now() > end) return false;
    await new Promise((r) => setTimeout(r, 150));
  }
};

describe('live browser tab sync', () => {
  let user;
  let appId;
  let tab; // the separate live tab
  let panel; // the panel on the application page

  before(async () => {
    await useTestDb('e2e_live');
    portal = await mockPortal.start(0);
    api = http.createServer(createApp());
    attachHandoffSocket(api);
    await new Promise((r) => api.listen(0, '127.0.0.1', r));
    wsBase = `ws://127.0.0.1:${api.address().port}`;
    ({ user } = await authService.register({ name: 'Asha Verma', email: 'asha.verma@example.com', password: 'SuperSecret123' }));
    await profileService.updateProfile(user._id, PROFILE);
    await documentService.storeDocument(user._id, uploadFile('resume.pdf', samplePdf()), { category: 'RESUME', makeDefault: true });
    await User.updateOne({ _id: user._id }, { $set: { 'autopilot.fillSensitive': false } });
  });

  after(async () => {
    tab?.close();
    panel?.close();
    await sessionManager.closeAll();
    await browserManager.shutdown();
    portal.server.close();
    api.close();
    await closeTestDb();
  });

  test('the tab can open before the browser exists and attaches when it starts', async () => {
    const app = await history.create(user._id, { companyName: 'IndiGo', jobTitle: 'Senior Software Engineer - Digital', applicationUrl: `${portal.url}/careers/job/R-1042?challenge=1` });
    appId = app._id;
    tab = viewer(user, appId); // opened at the same moment as Start
    await tab.open;
    const waiting = await tab.next((m) => m.type === 'status');
    assert.equal(waiting.state, 'waiting');
    assert.match(waiting.message, /Starting the browser/);

    await actions.start(user._id, appId);
    await tab.next((m) => m.type === 'status' && m.state === 'live');
    await tab.next((m) => m.type === 'frame');
    const page = await tab.next((m) => m.type === 'page' && /challenge=1/.test(m.url));
    assert.ok(page);
    const a = await workflow.waitForIdle(appId).then(() => Application.findById(appId));
    assert.equal(a.stage, 'CAPTCHA_REQUIRED');
  });

  test('a second viewer shares the same picture; input in one shows up in the other', async () => {
    panel = viewer(user, appId);
    await panel.open;
    await panel.next((m) => m.type === 'frame'); // the current picture straight away
    assert.equal(liveStream.viewerCount(appId), 2);

    // The user solves the human check in the PANEL (press + release)...
    const page = sessionManager.getPage(appId);
    const before = tab.frames;
    const box = await center(page, 'input[name="human"]');
    panel.send({ type: 'mouse', action: 'down', ...box });
    panel.send({ type: 'mouse', action: 'up', ...box });
    assert.ok(await until(() => page.isChecked('input[name="human"]')), 'the click reached the page');
    const btn = await center(page, 'button[type="submit"]');
    panel.send({ type: 'click', ...btn });
    await page.getByText('Apply now').waitFor();
    // ...and the TAB saw it happen.
    assert.ok(await until(() => tab.frames > before), 'the other viewer received new frames');
  });

  test('typing arrives in order; paste, Ctrl+A and Backspace work', async () => {
    const page = sessionManager.getPage(appId);
    await page.goto(`${portal.url}/careers/login`);
    const field = await center(page, '#username');
    tab.send({ type: 'mouse', action: 'down', ...field });
    tab.send({ type: 'mouse', action: 'up', ...field });
    for (const ch of 'asha.v') tab.send({ type: 'type', text: ch });
    tab.send({ type: 'type', text: 'erma@example.com', paste: true });
    assert.ok(await until(async () => (await page.inputValue('#username')) === 'asha.verma@example.com'), await page.inputValue('#username'));

    tab.send({ type: 'key', key: 'a', modifiers: ['Control'] });
    tab.send({ type: 'key', key: 'Backspace' });
    assert.ok(await until(async () => (await page.inputValue('#username')) === ''), 'select all + delete cleared it');
    // Not allowed: arbitrary Ctrl shortcuts (e.g. Ctrl+W, Ctrl+L)
    tab.send({ type: 'key', key: 'w', modifiers: ['Control'] });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(page.isClosed(), false);
  });

  test('a native dropdown: the options are sent to the viewer and the choice is applied', async () => {
    const page = sessionManager.getPage(appId);
    await page.goto(`${portal.url}/careers/register`);
    const sel = await center(page, '#countryCode');
    tab.messages.length = 0;
    tab.send({ type: 'mouse', action: 'down', ...sel });
    tab.send({ type: 'mouse', action: 'up', ...sel });
    const popup = await tab.next((m) => m.type === 'select');
    assert.ok(popup.options.length > 5);
    assert.equal(popup.options[popup.selectedIndex].label, '- Select -');
    const india = popup.options.findIndex((o) => /India/.test(o.label));
    assert.ok(india > 0);
    // Only the viewer that clicked gets the popup.
    assert.equal(panel.messages.some((m) => m.type === 'select'), false);

    await page.evaluate(() => {
      window.__changed = 0;
      document.querySelector('#countryCode').addEventListener('change', () => (window.__changed += 1));
    });
    tab.send({ type: 'select-option', token: popup.token, index: india });
    assert.ok(await until(async () => /India/.test(await page.locator('#countryCode option:checked').textContent())));
    assert.equal(await page.evaluate(() => window.__changed), 1, 'the page saw a change event');
    // A bad token does nothing.
    tab.send({ type: 'select-option', token: 'BAD"]', index: 0 });
    await new Promise((r) => setTimeout(r, 300));
    assert.match(await page.locator('#countryCode option:checked').textContent(), /India/);
  });

  test('when the browser closes the tab stays connected and is told so', async () => {
    await sessionManager.close(appId, 'TEST');
    const closed = await tab.next((m) => m.type === 'status' && m.state === 'waiting' && /closed/.test(m.message));
    assert.ok(closed);
    assert.equal(tab.ws.readyState, WebSocket.OPEN);
    panel.close();
    await until(() => liveStream.viewerCount(appId) === 1);
    tab.close();
    assert.ok(await until(() => liveStream.viewerCount(appId) === 0), 'the shared stream stops with the last viewer');
  });
});
