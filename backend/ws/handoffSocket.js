// Live browser over WebSocket: the picture of the automated browser plus full
// mouse and keyboard control of it.
//
// Several viewers can be connected at once (the panel on the application page
// and the separate live tab). They share one screencast (see liveStream.js),
// so whatever happens in the automated browser — the bot's actions, your input
// from any viewer, or clicks in the real Chrome window — appears in all of them.
//
// A viewer may connect before the browser exists (the live tab opens the
// moment you press Start): it is told "Starting the browser…" and attached as
// soon as the session is up. It also stays connected across a closed and
// reopened session.
//
// Security
//  - Connect with a single-use, 60-second ticket bound to (user, application)
//    from POST /api/applications/:id/handoff-ticket. No JWT in the URL.
//  - Only the owner of the application can get a ticket.
//  - Input events are validated and limited (allow-listed keys and shortcuts,
//    bounded text, in-viewport coordinates, rate limit). Their contents are
//    never logged: they may be a password or OTP.
//  - Chrome's debugging interface stays private to the server process.
const { WebSocketServer } = require('ws');
const { URL } = require('url');
const logger = require('../config/logger');
const { redeemTicket } = require('../services/events/streamTicketService');
const sessionManager = require('../services/browser/sessionManager');
const liveStream = require('../services/browser/liveStream');
const { Application } = require('../models');

const ALLOWED_KEYS = new Set(['Enter', 'Tab', 'Backspace', 'Delete', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Space']);
// Shortcuts allowed with Ctrl (select all, copy, cut, paste, undo, redo).
const SHORTCUT_CHARS = new Set(['a', 'c', 'x', 'v', 'z', 'y']);
const MODIFIERS = ['Shift', 'Control', 'Alt'];
const MAX_EVENTS_PER_SECOND = 120; // the viewer throttles moves (~20/s) and wheel (~25/s)
const MAX_TEXT = 2000; // a paste
const MAX_CONNECTION_MS = 4 * 60 * 60 * 1000;

function attachHandoffSocket(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      socket.destroy();
      return;
    }
    if (url.pathname !== '/ws/handoff') return; // other upgrade handlers may exist
    const ticket = redeemTicket(url.searchParams.get('ticket'), 'handoff');
    if (!ticket || !ticket.applicationId) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, ticket));
  });
  return wss;
}

// A native <select> opens a popup that Chrome does not include in the
// screencast. Instead of opening it, return its options so the viewer can
// show them; the choice comes back as 'select-option'.
async function nativeSelectAt(page, x, y) {
  return page
    .evaluate(
      ({ px, py }) => {
        const el = document.elementFromPoint(px, py);
        const sel = el && el.closest ? el.closest('select') : null;
        if (!sel || sel.multiple || sel.size > 1 || sel.disabled) return null;
        const token = Math.random().toString(36).slice(2, 10);
        sel.setAttribute('data-jm-live-select', token);
        sel.focus();
        const r = sel.getBoundingClientRect();
        return {
          token,
          selectedIndex: sel.selectedIndex,
          options: Array.from(sel.options)
            .slice(0, 500)
            .map((o) => ({ label: (o.label || o.text || '').trim(), disabled: o.disabled, group: o.parentElement && o.parentElement.tagName === 'OPTGROUP' ? o.parentElement.label : null })),
          rect: { x: r.left, y: r.top, width: r.width, height: r.height },
        };
      },
      { px: x, py: y }
    )
    .catch(() => null);
}

// The page's size in CSS pixels. Visible Chrome has no fixed viewport (the
// page takes the window's size), so it is read from the page, briefly cached.
const vpCache = new WeakMap();
async function viewportOf(page) {
  const fixed = page.viewportSize();
  if (fixed) return fixed;
  const hit = vpCache.get(page);
  if (hit && Date.now() - hit.at < 1000) return hit.vp;
  const vp = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })).catch(() => ({ width: 1280, height: 800 }));
  vpCache.set(page, { vp, at: Date.now() });
  return vp;
}

async function onConnection(ws, { userId, applicationId }) {
  const sendSelf = (obj) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj));
  };

  // Queue input from the moment the socket opens, and apply it strictly in
  // order (typing must never be reordered).
  let ready = false;
  let queue = Promise.resolve();
  const early = [];
  let budget = MAX_EVENTS_PER_SECOND;
  const refill = setInterval(() => {
    budget = MAX_EVENTS_PER_SECOND;
  }, 1000);
  let swallowUp = false; // the mouse-up that follows a <select> press

  async function handle(raw) {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const page = sessionManager.getPage(applicationId);
    if (!page || page.isClosed()) return;
    sessionManager.touch(applicationId);
    const vp = await viewportOf(page);
    const inBounds = (x, y) => Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x <= vp.width && y <= vp.height;
    const button = ['left', 'right', 'middle'].includes(msg.button) ? msg.button : 'left';
    const clickCount = Number.isInteger(msg.clickCount) && msg.clickCount >= 1 && msg.clickCount <= 3 ? msg.clickCount : 1;
    try {
      switch (msg.type) {
        case 'mouse': {
          if (!inBounds(msg.x, msg.y)) break;
          if (msg.action === 'move') {
            await page.mouse.move(msg.x, msg.y);
          } else if (msg.action === 'down') {
            if (button === 'left' && clickCount === 1) {
              const sel = await nativeSelectAt(page, msg.x, msg.y);
              if (sel) {
                swallowUp = true;
                sendSelf({ type: 'select', ...sel });
                break;
              }
            }
            await page.mouse.move(msg.x, msg.y);
            await page.mouse.down({ button, clickCount });
          } else if (msg.action === 'up') {
            if (swallowUp) {
              swallowUp = false;
              break;
            }
            await page.mouse.move(msg.x, msg.y);
            await page.mouse.up({ button, clickCount });
          }
          break;
        }
        case 'click': {
          if (!inBounds(msg.x, msg.y)) break;
          const sel = button === 'left' ? await nativeSelectAt(page, msg.x, msg.y) : null;
          if (sel) sendSelf({ type: 'select', ...sel });
          else await page.mouse.click(msg.x, msg.y, { button, clickCount });
          break;
        }
        case 'select-option': {
          if (typeof msg.token !== 'string' || !/^[a-z0-9]{1,12}$/.test(msg.token) || !Number.isInteger(msg.index) || msg.index < 0) break;
          const loc = page.locator(`select[data-jm-live-select="${msg.token}"]`);
          if (await loc.count()) {
            await loc.selectOption({ index: msg.index });
            await loc.evaluate((el) => el.removeAttribute('data-jm-live-select')).catch(() => {});
          }
          break;
        }
        case 'type': {
          if (typeof msg.text !== 'string' || !msg.text || msg.text.length > MAX_TEXT) break;
          // A paste is inserted in one go; keystrokes are typed so pages see key events.
          if (msg.paste || msg.text.length > 20) await page.keyboard.insertText(msg.text);
          else await page.keyboard.type(msg.text);
          break;
        }
        case 'key': {
          const mods = Array.isArray(msg.modifiers) ? [...new Set(msg.modifiers.map((m) => (m === 'Meta' ? 'Control' : m)).filter((m) => MODIFIERS.includes(m)))] : [];
          const k = typeof msg.key === 'string' ? msg.key : '';
          const isShortcut = k.length === 1 && SHORTCUT_CHARS.has(k.toLowerCase()) && mods.includes('Control');
          if (!ALLOWED_KEYS.has(k) && !isShortcut) break;
          const name = k === 'Space' ? ' ' : isShortcut ? k.toLowerCase() : k;
          await page.keyboard.press([...mods, name].join('+'));
          break;
        }
        case 'scroll': {
          const dy = Number.isFinite(msg.deltaY) ? Math.max(-2000, Math.min(2000, msg.deltaY)) : 0;
          const dx = Number.isFinite(msg.deltaX) ? Math.max(-2000, Math.min(2000, msg.deltaX)) : 0;
          // Wheel at the pointer's position, so the element under the
          // pointer (a dialog, an inner scroll box) scrolls, as in a real browser.
          if (inBounds(msg.x, msg.y)) await page.mouse.move(msg.x, msg.y);
          if (dx || dy) await page.mouse.wheel(dx, dy);
          break;
        }
        case 'scroll-to':
          if (msg.position === 'top' || msg.position === 'bottom') {
            await page.evaluate((pos) => window.scrollTo({ top: pos === 'top' ? 0 : document.documentElement.scrollHeight, behavior: 'instant' }), msg.position);
          }
          break;
        case 'refresh-frame':
          await liveStream.refresh(applicationId);
          break;
        default:
          break;
      }
    } catch (err) {
      // Never log msg contents (could be a password or OTP).
      logger.warn('Live browser input failed', { applicationId, type: msg.type, err: err.message });
    }
  }

  const enqueue = (raw) => {
    if (budget <= 0) return;
    budget -= 1;
    queue = queue.then(() => handle(raw)).catch(() => {});
  };
  ws.on('message', (raw) => {
    if (ready) enqueue(raw);
    else if (early.length < 50) early.push(raw);
  });

  const app = await Application.findOne({ _id: applicationId, user: userId }, '_id').lean();
  if (!app) {
    sendSelf({ type: 'error', message: 'Application not found.' });
    ws.close(4404, 'not-found');
    clearInterval(refill);
    return;
  }

  const leave = liveStream.join(applicationId, (text) => {
    if (ws.readyState === ws.OPEN) ws.send(text);
  });
  ready = true;
  for (const raw of early.splice(0)) enqueue(raw);

  const maxAge = setTimeout(() => ws.close(4000, 'reconnect'), MAX_CONNECTION_MS);
  ws.on('close', () => {
    clearInterval(refill);
    clearTimeout(maxAge);
    leave();
  });
}

module.exports = { attachHandoffSocket };
