// One live picture per automated browser, shared by every viewer.
//
// Each application's page is captured once (Chrome DevTools screencast) and
// every connected viewer — the panel on the application page, the separate
// live tab, a second device — receives the same frames. So the automation's
// own actions, and anything you do in any viewer (or directly in the real
// Chrome window when it is not headless), show up everywhere at once.
//
// A hub exists while at least one viewer is connected. It follows the
// session: it waits while the browser is starting, re-attaches after a
// navigation to a new tab or a restarted session, and tells viewers when the
// browser is closed.
const logger = require('../../config/logger');
const sessionManager = require('./sessionManager');

const hubs = new Map(); // applicationId -> hub
const TICK_MS = 1000;

function broadcast(hub, msg) {
  const text = JSON.stringify(msg);
  for (const v of hub.viewers) v.send(text);
}

async function detach(hub) {
  const { cdp } = hub;
  hub.cdp = null;
  hub.page = null;
  if (cdp) {
    await cdp.send('Page.stopScreencast').catch(() => {});
    await cdp.detach().catch(() => {});
  }
}

async function attach(hub, page) {
  await detach(hub);
  hub.page = page;
  const cdp = await page.context().newCDPSession(page);
  hub.cdp = cdp;
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    hub.lastFrame = { type: 'frame', data, width: metadata.deviceWidth, height: metadata.deviceHeight };
    broadcast(hub, hub.lastFrame);
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: 1920, maxHeight: 1200, everyNthFrame: 1 });
  // The screencast only sends on change: send the current picture now.
  await sendStill(hub);
}

async function sendStill(hub) {
  const page = hub.page;
  if (!page || page.isClosed()) return;
  const shot = await page.screenshot({ type: 'jpeg', quality: 70 }).catch(() => null);
  const vp = page.viewportSize() || (await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })).catch(() => ({ width: 1280, height: 800 })));
  if (shot) {
    hub.lastFrame = { type: 'frame', data: shot.toString('base64'), width: vp.width, height: vp.height };
    broadcast(hub, hub.lastFrame);
  }
}

function setState(hub, state, message) {
  if (hub.state === state && hub.message === message) return;
  hub.state = state;
  hub.message = message;
  broadcast(hub, { type: 'status', state, message });
}

// Keep the hub pointed at the session's current page.
async function sync(hub) {
  if (hub.busy) return;
  hub.busy = true;
  try {
    const session = sessionManager.get(hub.id);
    const page = session ? sessionManager.getPage(hub.id) : null;
    if (!page || page.isClosed()) {
      if (hub.page) await detach(hub);
      setState(hub, 'waiting', hub.everAttached ? 'The browser is closed. It reopens when the automation continues (or press Retry).' : 'Starting the browser…');
      return;
    }
    session.viewers = hub.viewers.size; // a watched session is never closed as idle
    if (page !== hub.page) {
      await attach(hub, page);
      hub.everAttached = true;
    }
    setState(hub, 'live', null);
    const url = page.url();
    if (url !== hub.url) {
      hub.url = url;
      broadcast(hub, { type: 'page', url });
    }
  } catch (err) {
    logger.warn('Live view attach failed', { applicationId: hub.id, err: err.message });
    hub.page = null; // try again on the next tick
  } finally {
    hub.busy = false;
  }
}

/**
 * Add a viewer. `send(text)` delivers a message to it. Returns `leave()`.
 */
function join(applicationId, send) {
  const id = String(applicationId);
  let hub = hubs.get(id);
  if (!hub) {
    hub = { id, viewers: new Set(), cdp: null, page: null, lastFrame: null, url: null, state: null, message: null, busy: false, everAttached: false };
    hub.timer = setInterval(() => sync(hub), TICK_MS);
    hubs.set(id, hub);
  }
  const viewer = { send };
  hub.viewers.add(viewer);
  // Catch the newcomer up.
  if (hub.state) send(JSON.stringify({ type: 'status', state: hub.state, message: hub.message }));
  if (hub.lastFrame && hub.page) send(JSON.stringify(hub.lastFrame));
  if (hub.url) send(JSON.stringify({ type: 'page', url: hub.url }));
  sync(hub);

  return function leave() {
    hub.viewers.delete(viewer);
    if (hub.viewers.size > 0) return;
    clearInterval(hub.timer);
    hubs.delete(id);
    const session = sessionManager.get(id);
    if (session) session.viewers = 0;
    detach(hub);
  };
}

// Ask for a fresh picture (e.g. after input that changes nothing visible).
function refresh(applicationId) {
  const hub = hubs.get(String(applicationId));
  return hub ? sendStill(hub) : null;
}

function viewerCount(applicationId) {
  return hubs.get(String(applicationId))?.viewers.size || 0;
}

module.exports = { join, refresh, viewerCount };
