// Owns the automated Chrome.
//
// Two modes (BROWSER_WINDOW_MODE):
//
//  tabs (default when Chrome is visible, BROWSER_HEADLESS=false)
//    One real Chrome window per Job Maxxxing user, with its own Chrome profile
//    in BROWSER_PROFILE_DIR/<userId>. Each application opens as a NEW TAB in
//    that window, so you can watch and use it like any Chrome tab, and portal
//    sign-ins are kept between applications. This is a separate profile, never
//    your everyday Chrome profile (Chrome does not allow automating that one,
//    and it keeps your own accounts away from the bot).
//
//  isolated (default when headless)
//    A single Chrome process; every application gets its own BrowserContext
//    (separate cookies, storage and cache) that is thrown away afterwards.
//
// Responsible automation (both modes):
//  - The real Chrome user agent is used; no fingerprint spoofing, no stealth
//    plugins, no hiding of navigator.webdriver. Chrome shows its own
//    "controlled by automated test software" bar.
//  - Playwright talks to Chrome over a pipe, so no remote-debugging port is
//    opened on the network.
//  - Navigations to private-network addresses are blocked (SSRF protection).
//  - Chrome's password manager is switched off in the bot's profile, so
//    portal passwords typed by the bot are never saved by Chrome.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const env = require('../../config/env');
const logger = require('../../config/logger');
const { hostIsPrivate } = require('../../utils/urlGuard');

const ARGS = ['--disable-dev-shm-usage', '--no-first-run', '--no-default-browser-check'];
// Chrome's sandbox stays ON on Windows and macOS (Playwright turns it off by
// default, which also shows a "--no-sandbox" warning bar). On Linux servers
// running as root the sandbox cannot start, so it stays off there.
const SANDBOX = process.platform === 'win32' || process.platform === 'darwin';

// Which browser: the installed Google Chrome, unless BROWSER_EXECUTABLE_PATH
// names a specific one.
function launchTarget() {
  return env.BROWSER_EXECUTABLE_PATH ? { executablePath: env.BROWSER_EXECUTABLE_PATH } : { channel: 'chrome' };
}

// A readable name for the browser in use (shown in Settings and the log).
function browserName(p = env.BROWSER_EXECUTABLE_PATH) {
  if (!p) return 'Google Chrome (installed)';
  if (/msedge/i.test(p)) return 'Microsoft Edge';
  if (/ms-playwright|chrome-for-testing|chromium/i.test(p)) return "Playwright's test browser (Chrome for Testing / Chromium)";
  if (/brave/i.test(p)) return 'Brave';
  if (/chrome/i.test(p)) return 'Google Chrome';
  return p;
}

function explainLaunchError(err) {
  if (!env.BROWSER_EXECUTABLE_PATH && /distribution 'chrome' is not found|chrome.*not found/i.test(err.message)) {
    err.message = 'Google Chrome was not found in its usual place. Install Google Chrome, or set BROWSER_EXECUTABLE_PATH in backend/.env to the full path of chrome.exe.';
  } else if (env.BROWSER_EXECUTABLE_PATH && /Executable doesn't exist|ENOENT|spawn/i.test(err.message)) {
    err.message = `No browser at BROWSER_EXECUTABLE_PATH (${env.BROWSER_EXECUTABLE_PATH}). Fix the path, or leave it empty to use the installed Google Chrome.`;
  }
  return err;
}
let browserPromise = null; // isolated mode
const userContexts = new Map(); // tabs mode: userId -> Promise<BrowserContext>
const claimed = new WeakSet(); // tabs already used by an application
const disconnectListeners = new Set();

const tabsMode = () => env.BROWSER_WINDOW_MODE === 'tabs';

function emitDisconnected(scope) {
  for (const fn of disconnectListeners) fn(scope);
}

async function configureContext(context) {
  context.setDefaultTimeout(15000);
  context.setDefaultNavigationTimeout(env.BROWSER_NAV_TIMEOUT_MS);
  // Block top-level navigations (and iframes) to private networks unless allowed.
  if (!env.ALLOW_PRIVATE_NETWORK_PORTALS) {
    await context.route('**/*', async (route) => {
      const req = route.request();
      if (req.resourceType() === 'document') {
        try {
          const { protocol, hostname } = new URL(req.url());
          if (!['http:', 'https:', 'about:', 'data:', 'blob:', 'chrome:'].includes(protocol) || ((protocol === 'http:' || protocol === 'https:') && (await hostIsPrivate(hostname)))) {
            logger.warn('Blocked navigation to disallowed address', { host: hostname });
            return route.abort('blockedbyclient');
          }
        } catch {
          return route.abort('blockedbyclient');
        }
      }
      return route.continue();
    });
  }
}

// ---------- isolated mode
async function getBrowser() {
  if (!browserPromise) {
    browserPromise = chromium
      .launch({ headless: env.BROWSER_HEADLESS, ...launchTarget(), chromiumSandbox: SANDBOX, args: ARGS })
      .then((browser) => {
        browser.on('disconnected', () => {
          logger.warn('Browser process disconnected');
          browserPromise = null;
          emitDisconnected(null);
        });
        logger.info('Browser launched', { browser: browserName(), version: browser.version(), headless: env.BROWSER_HEADLESS, mode: 'isolated' });
        return browser;
      })
      .catch((err) => {
        browserPromise = null;
        throw explainLaunchError(err);
      });
  }
  return browserPromise;
}

async function newIsolatedContext() {
  const browser = await getBrowser();
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    acceptDownloads: false,
    locale: 'en-IN',
    javaScriptEnabled: true,
    serviceWorkers: 'block',
  });
  await configureContext(context);
  return context;
}

// ---------- tabs mode
// Turn off Chrome's "Save password?" in the bot's profile.
function disablePasswordSaving(dir) {
  try {
    const prefsDir = path.join(dir, 'Default');
    fs.mkdirSync(prefsDir, { recursive: true });
    const file = path.join(prefsDir, 'Preferences');
    let prefs = {};
    if (fs.existsSync(file)) prefs = JSON.parse(fs.readFileSync(file, 'utf8'));
    prefs.credentials_enable_service = false;
    prefs.credentials_enable_autosignin = false;
    prefs.profile = { ...(prefs.profile || {}), password_manager_enabled: false };
    fs.writeFileSync(file, JSON.stringify(prefs));
  } catch (err) {
    logger.warn('Could not update the bot profile preferences', { err: err.message });
  }
}

function userContext(userId) {
  const id = String(userId).replace(/[^a-zA-Z0-9_-]/g, '');
  if (!userContexts.has(id)) {
    const dir = path.join(env.BROWSER_PROFILE_DIR, id);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    disablePasswordSaving(dir);
    const promise = chromium
      .launchPersistentContext(dir, {
        headless: env.BROWSER_HEADLESS,
        ...launchTarget(),
        chromiumSandbox: SANDBOX,
        args: [...ARGS, '--window-size=1366,900'],
        // Visible: the page uses the real window size (resize it as you like).
        viewport: env.BROWSER_HEADLESS ? { width: 1280, height: 800 } : null,
        acceptDownloads: false,
        locale: 'en-IN',
        serviceWorkers: 'block',
      })
      .then(async (context) => {
        await configureContext(context);
        context.on('close', () => {
          logger.info('Chrome window closed', { userId: id });
          userContexts.delete(id);
          emitDisconnected({ userId: id });
        });
        logger.info('Browser launched', { browser: browserName(), headless: env.BROWSER_HEADLESS, mode: 'tabs' });
        return context;
      })
      .catch((err) => {
        userContexts.delete(id);
        if (/user data directory is already in use|ProcessSingleton|profile.*in use/i.test(err.message)) {
          err.message = `The bot's Chrome profile is in use by another Chrome window (${dir}). Close that window and try again.`;
        }
        throw explainLaunchError(err);
      });
    userContexts.set(id, promise);
  }
  return userContexts.get(id);
}

function claim(page) {
  claimed.add(page);
}

/**
 * A page for a new application session.
 * tabs: a new tab in the user's bot Chrome window (shared context).
 * isolated: the first page of a new private context.
 */
async function newSessionPage(userId) {
  if (tabsMode()) {
    const context = await userContext(userId);
    // A fresh window starts with one empty tab: use it.
    let page = context.pages().find((p) => !claimed.has(p) && !p.isClosed() && p.url() === 'about:blank');
    if (!page) page = await context.newPage();
    claim(page);
    if (!env.BROWSER_HEADLESS) await page.bringToFront().catch(() => {});
    return { context, page, shared: true };
  }
  const context = await newIsolatedContext();
  const page = await context.newPage();
  return { context, page, shared: false };
}

function onBrowserDisconnected(fn) {
  disconnectListeners.add(fn);
  return () => disconnectListeners.delete(fn);
}

async function shutdown() {
  for (const [, p] of [...userContexts]) {
    try {
      await (await p).close();
    } catch {
      /* already closed */
    }
  }
  userContexts.clear();
  if (!browserPromise) return;
  try {
    const browser = await browserPromise;
    await browser.close();
  } catch {
    /* already closed */
  }
  browserPromise = null;
}

module.exports = { getBrowser, newIsolatedContext, newSessionPage, claim, onBrowserDisconnected, shutdown, tabsMode, browserName, launchTarget };
