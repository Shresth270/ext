// End-to-end: "tabs" mode — the bot's own Chrome window, one tab per
// application (what you get with BROWSER_HEADLESS=false). Run headless here,
// with the same code path.
process.env.BROWSER_WINDOW_MODE = 'tabs';
process.env.BROWSER_PROFILE_DIR = require('path').join(require('os').tmpdir(), `jm-profiles-${process.pid}`);
require('../helpers/env');
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { useTestDb, closeTestDb } = require('../helpers/db');
const mockPortal = require('../../../mock-portal/server');
const sessionManager = require('../../services/browser/sessionManager');
const browserManager = require('../../services/browser/browserManager');
const liveStream = require('../../services/browser/liveStream');
const env = require('../../config/env');

const fakeApp = (user) => ({ _id: new mongoose.Types.ObjectId(), user });
const until = async (fn, ms = 10000) => {
  const end = Date.now() + ms;
  for (;;) {
    if (await fn()) return true;
    if (Date.now() > end) return false;
    await new Promise((r) => setTimeout(r, 100));
  }
};

describe('bot Chrome window: a tab per application', () => {
  let portal;
  const asha = new mongoose.Types.ObjectId();
  const ravi = new mongoose.Types.ObjectId();
  const a = fakeApp(asha);
  const b = fakeApp(asha);
  const c = fakeApp(ravi);

  before(async () => {
    await useTestDb('e2e_tabs');
    portal = await mockPortal.start(0);
  });
  after(async () => {
    await sessionManager.closeAll();
    await browserManager.shutdown();
    portal.server.close();
    await closeTestDb();
    fs.rmSync(env.BROWSER_PROFILE_DIR, { recursive: true, force: true });
  });

  test("one user's applications are tabs in the same window; another user gets their own window", async () => {
    assert.equal(env.BROWSER_WINDOW_MODE, 'tabs');
    const sa = await sessionManager.open(a);
    const sb = await sessionManager.open(b);
    const sc = await sessionManager.open(c);
    assert.equal(sa.context, sb.context, 'same window');
    assert.notEqual(sa.context, sc.context, 'separate window per user');
    assert.notEqual(sa.page, sb.page, 'separate tabs');
    assert.equal(sa.context.pages().length, 2, 'the empty first tab was reused, then one more');
    // A Chrome profile of its own, with password saving switched off
    const prefs = JSON.parse(fs.readFileSync(path.join(env.BROWSER_PROFILE_DIR, String(asha), 'Default', 'Preferences'), 'utf8'));
    assert.equal(prefs.credentials_enable_service, false);
    assert.equal(prefs.profile.password_manager_enabled, false);
  });

  test('portal sign-ins are shared between the tabs (same Chrome profile)', async () => {
    const pa = sessionManager.getPage(a._id);
    const pb = sessionManager.getPage(b._id);
    await pa.goto(`${portal.url}/careers/login`);
    await pa.evaluate(() => {
      document.cookie = 'portal_session=signed-in; path=/';
    });
    await pb.goto(`${portal.url}/careers/login`);
    assert.match(await pb.evaluate(() => document.cookie), /portal_session=signed-in/);
    const pc = sessionManager.getPage(c._id);
    await pc.goto(`${portal.url}/careers/login`);
    assert.doesNotMatch(await pc.evaluate(() => document.cookie), /portal_session/, "another user's window does not see it");
  });

  test("a tab opened by an application's page belongs to that application only", async () => {
    const pa = sessionManager.getPage(a._id);
    const pb = sessionManager.getPage(b._id);
    await pa.evaluate((u) => window.open(u), `${portal.url}/careers/register`);
    assert.ok(await until(() => sessionManager.getPage(a._id) !== pa), 'application A follows its new tab');
    assert.match(sessionManager.getPage(a._id).url(), /register/);
    assert.equal(sessionManager.getPage(b._id), pb, 'application B is unaffected');
    assert.equal(sessionManager.get(a._id).pages.length, 2);
  });

  test('the live view shows the right tab', async () => {
    const got = [];
    const leave = liveStream.join(b._id, (t) => got.push(JSON.parse(t)));
    assert.ok(await until(() => got.some((m) => m.type === 'page' && /careers\/login/.test(m.url))));
    assert.ok(await until(() => got.some((m) => m.type === 'frame')));
    leave();
  });

  test("closing an application closes only its tabs; the window and other tabs stay", async () => {
    const ctx = sessionManager.get(b._id).context;
    await sessionManager.close(a._id, 'TEST');
    assert.equal(ctx.pages().length, 1, "only B's tab is left");
    assert.equal(sessionManager.getPage(b._id).isClosed(), false);
    // A new application reuses the same window
    const d = fakeApp(asha);
    const sd = await sessionManager.open(d);
    assert.equal(sd.context, ctx);
    assert.equal(ctx.pages().length, 2);
  });
});
