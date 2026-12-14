// Keeps the live browser objects for each application in memory:
//   applicationId -> { context, page, pages, shared, userId, secrets, lastActivity }
//
// `pages` are this application's tabs (its first tab plus any the portal
// opened from it). In tabs mode the context is the user's shared Chrome
// window, so only those tabs belong to the session.
//
// Why memory and not the DB: Playwright objects cannot be serialised. The DB
// keeps a BrowserSession record so the UI can show the state, and the
// workflow is written so a lost session (restart, crash, idle timeout) can be
// re-opened without losing the user's decisions.
//
// `secrets` holds a company-portal password or similar ONLY for the life of
// the session. It is never written to disk or logs.
const env = require('../../config/env');
const logger = require('../../config/logger');
const AppError = require('../../utils/AppError');
const { BrowserSession } = require('../../models');
const { newSessionPage, claim, onBrowserDisconnected } = require('./browserManager');
const { safeUrlForStorage } = require('../../utils/urlGuard');

const sessions = new Map();
const lostListeners = new Set();
const editListeners = new Set();
const hooked = new WeakSet();

// Runs in every page and frame of a session: when the person types in or
// changes a field directly on the portal, tell the server (debounced).
function EDIT_HOOK() {
  if (window.__jmEditHook) return;
  window.__jmEditHook = true;
  let t = null;
  const ping = () => {
    clearTimeout(t);
    t = setTimeout(() => {
      try {
        if (window.__jmUserEdit) window.__jmUserEdit();
      } catch (e) {
        /* page navigating */
      }
    }, 500);
  };
  document.addEventListener('change', ping, true);
  document.addEventListener('input', ping, true);
}

async function installEditHook(p, session) {
  if (hooked.has(p)) return;
  hooked.add(p);
  try {
    await p.exposeBinding('__jmUserEdit', () => {
      if (session.closed) return;
      // Changes the bot itself just made are not "your" edits.
      if (Date.now() - (session.lastBotFill || 0) < 1500) return;
      for (const fn of editListeners) fn(session.applicationId);
    });
    await p.addInitScript(EDIT_HOOK);
    await p.evaluate(EDIT_HOOK).catch(() => {});
  } catch (err) {
    logger.warn('Could not watch the page for edits', { applicationId: session.applicationId, err: err.message });
  }
}

// The person edited a field on the portal page (directly, or through the
// website's live browser). Listeners get the applicationId.
function onUserEdit(fn) {
  editListeners.add(fn);
  return () => editListeners.delete(fn);
}

// The bot is about to change / just changed a field itself.
function markBotFill(applicationId) {
  const s = get(applicationId);
  if (s) s.lastBotFill = Date.now();
}

function key(applicationId) {
  return String(applicationId);
}

function has(applicationId) {
  const s = sessions.get(key(applicationId));
  return Boolean(s && !s.closed);
}

function get(applicationId) {
  const s = sessions.get(key(applicationId));
  if (!s || s.closed) return null;
  return s;
}

function activeCount() {
  return [...sessions.values()].filter((s) => !s.closed).length;
}

async function open(application) {
  const id = key(application._id);
  const existing = get(id);
  if (existing) return existing;
  if (activeCount() >= env.MAX_CONCURRENT_SESSIONS) {
    throw new AppError(429, 'CONCURRENCY_LIMIT', 'Too many automations are running. Try again in a few minutes.');
  }

  const { context, page, shared } = await newSessionPage(application.user);
  const record = await BrowserSession.create({ application: application._id, user: application.user });
  const session = {
    applicationId: id,
    userId: String(application.user),
    context,
    page,
    pages: [page],
    shared,
    record,
    secrets: new Map(),
    lastActivity: Date.now(),
    closed: false,
    acceptNextDialog: false,
    dialogMessages: [],
    viewers: 0,
  };
  sessions.set(id, session);

  const watchPage = (p) => {
    // Alerts/confirms block the page. Accept only when the workflow expects
    // one (e.g. "Are you sure you want to submit?" after user approval).
    p.on('dialog', async (dialog) => {
      session.dialogMessages.push(String(dialog.message()).slice(0, 300));
      try {
        if (session.acceptNextDialog) {
          session.acceptNextDialog = false;
          await dialog.accept();
        } else {
          await dialog.dismiss();
        }
      } catch {
        /* dialog already handled */
      }
    });
    p.on('framenavigated', (frame) => {
      if (frame === p.mainFrame()) {
        session.lastActivity = Date.now();
        BrowserSession.updateOne({ _id: record._id }, { $set: { currentUrl: safeUrlForStorage(frame.url()), lastActivityAt: new Date() } }).catch(() => {});
      }
    });
  };
  watchPage(page);
  await installEditHook(page, session);
  // Some portals open the application form in a new tab: follow it. In a
  // shared window only tabs opened from this application's tabs are followed.
  const onPage = async (p) => {
    if (session.closed) return;
    if (shared) {
      const opener = await p.opener().catch(() => null);
      if (!opener || !session.pages.includes(opener)) return;
      claim(p);
    }
    watchPage(p);
    installEditHook(p, session);
    session.pages.push(p);
    session.page = p;
    p.on('close', () => {
      if (session.page === p) session.page = lastOpenPage(session);
    });
  };
  context.on('page', onPage);
  session.stopFollowing = () => context.off('page', onPage);
  return session;
}

function lastOpenPage(s) {
  const open = s.pages.filter((p) => !p.isClosed());
  return open[open.length - 1] || null;
}

// Show this application's tab (visible Chrome only).
async function bringToFront(applicationId) {
  const page = getPage(applicationId);
  if (!page || env.BROWSER_HEADLESS) return false;
  await page.bringToFront().catch(() => {});
  return true;
}

function getPage(applicationId) {
  const s = get(applicationId);
  if (!s) return null;
  if (!s.page || s.page.isClosed()) s.page = lastOpenPage(s);
  return s.page;
}

function requirePage(applicationId) {
  const page = getPage(applicationId);
  if (!page) {
    const err = new Error('Browser session not available');
    err.code = 'SESSION_LOST';
    throw err;
  }
  touch(applicationId);
  return page;
}

function touch(applicationId) {
  const s = get(applicationId);
  if (s) s.lastActivity = Date.now();
}

function setSecret(applicationId, name, value) {
  const s = get(applicationId);
  if (!s) throw Object.assign(new Error('Browser session not available'), { code: 'SESSION_LOST' });
  s.secrets.set(name, value);
}

function getSecret(applicationId, name) {
  const s = get(applicationId);
  return s ? s.secrets.get(name) : undefined;
}

function deleteSecret(applicationId, name) {
  const s = get(applicationId);
  if (s) s.secrets.delete(name);
}

async function close(applicationId, reason = 'CLOSED', status = 'CLOSED') {
  const id = key(applicationId);
  const s = sessions.get(id);
  if (!s) return;
  s.closed = true;
  s.secrets.clear();
  sessions.delete(id);
  try {
    if (s.shared) {
      // Close only this application's tabs; the window stays for the others.
      s.stopFollowing?.();
      for (const p of s.pages) if (!p.isClosed()) await p.close().catch(() => {});
    } else {
      await s.context.close();
    }
  } catch {
    /* already gone */
  }
  await BrowserSession.updateOne({ _id: s.record._id }, { $set: { status, closedAt: new Date(), closeReason: reason } }).catch(() => {});
  logger.info('Browser session closed', { applicationId: id, reason });
}

function onSessionLost(fn) {
  lostListeners.add(fn);
}

// Called by the reaper job.
async function closeIdleSessions() {
  const cutoff = Date.now() - env.BROWSER_SESSION_IDLE_MINUTES * 60 * 1000;
  const idle = [...sessions.values()].filter((s) => !s.closed && s.lastActivity < cutoff && s.viewers === 0);
  for (const s of idle) {
    await close(s.applicationId, 'SESSION_TIMEOUT', 'CLOSED');
    for (const fn of lostListeners) fn(s.applicationId, 'SESSION_TIMEOUT');
  }
  return idle.length;
}

// If Chrome dies (or a user's bot window is closed), those sessions are gone.
onBrowserDisconnected((scope) => {
  for (const s of [...sessions.values()].filter((x) => !scope || x.userId === scope.userId)) {
    s.closed = true;
    sessions.delete(s.applicationId);
    BrowserSession.updateOne({ _id: s.record._id }, { $set: { status: 'LOST', closedAt: new Date(), closeReason: 'BROWSER_CRASH' } }).catch(() => {});
    for (const fn of lostListeners) fn(s.applicationId, 'BROWSER_CRASH');
  }
});

// On startup, sessions from a previous process no longer exist.
async function markOrphanedSessionsLost() {
  const r = await BrowserSession.updateMany({ status: 'ACTIVE' }, { $set: { status: 'LOST', closedAt: new Date(), closeReason: 'SERVER_RESTART' } });
  return r.modifiedCount;
}

async function closeAll() {
  for (const id of [...sessions.keys()]) await close(id, 'SHUTDOWN');
}

module.exports = {
  open,
  has,
  get,
  getPage,
  requirePage,
  touch,
  setSecret,
  getSecret,
  deleteSecret,
  close,
  closeAll,
  closeIdleSessions,
  onSessionLost,
  markOrphanedSessionsLost,
  activeCount,
  bringToFront,
  onUserEdit,
  markBotFill,
};
