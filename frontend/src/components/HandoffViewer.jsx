// Live view of the automated browser, with full mouse and keyboard control.
//
// What you see is the real page: the bot's actions, and anything done in any
// other viewer (the panel, the live tab, the real Chrome window when it is not
// headless) appear here at once. What you do here — click, double-click,
// right-click, drag, hover, type, Ctrl+A / Ctrl+Z, paste, scroll — happens in
// the automated browser.
//
// Native dropdowns (<select>) open a popup that Chrome does not include in the
// picture, so their options are shown here instead.
//
// Scrolling: the mouse wheel over the view scrolls ONLY the portal page.
// Wheel steps are scaled to the size of the view and combined into at most
// ~25 messages a second so none are dropped.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client';

const SPECIAL = new Set(['Enter', 'Tab', 'Backspace', 'Delete', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);
const SHORTCUTS = new Set(['a', 'c', 'x', 'z', 'y']); // Ctrl+V is handled as a paste
const FLUSH_MS = 40;
const MOVE_MS = 50;
const MAX_STEP = 2000; // the server accepts at most this per message
const BUTTONS = ['left', 'middle', 'right'];

function SelectPopup({ popup, scale, viewHeight, onPick, onClose }) {
  const [q, setQ] = useState('');
  const listRef = useRef(null);
  const search = popup.options.length > 12;
  const shown = useMemo(
    () => popup.options.map((o, index) => ({ ...o, index })).filter((o) => !q || o.label.toLowerCase().includes(q.toLowerCase())),
    [popup.options, q]
  );
  useEffect(() => {
    const cur = listRef.current?.querySelector('.current');
    if (cur) cur.scrollIntoView({ block: 'nearest' });
  }, []);
  // Open below the dropdown, or above it when there is more room there.
  const left = Math.max(0, popup.rect.x * scale);
  const below = viewHeight - (popup.rect.y + popup.rect.height) * scale - 8;
  const above = popup.rect.y * scale - 8;
  const up = below < 220 && above > below;
  const room = Math.max(120, Math.min(340, up ? above : below)) - (search ? 40 : 0);
  const place = up ? { bottom: viewHeight - popup.rect.y * scale + 2 } : { top: (popup.rect.y + popup.rect.height) * scale + 2 };
  return (
    <div className="live-select" style={{ left, ...place, minWidth: Math.max(180, popup.rect.width * scale) }} onMouseDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      {search ? (
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search…"
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') onClose();
            if (e.key === 'Enter' && shown.find((o) => !o.disabled)) onPick(shown.find((o) => !o.disabled).index);
          }}
        />
      ) : null}
      <ul ref={listRef} role="listbox" style={{ maxHeight: room }}>
        {shown.map((o) => (
          <li key={o.index} role="option" aria-selected={o.index === popup.selectedIndex} aria-disabled={o.disabled} className={`${o.index === popup.selectedIndex ? 'current' : ''} ${o.disabled ? 'disabled' : ''}`} onClick={() => !o.disabled && onPick(o.index)}>
            {o.group ? <span className="muted small">{o.group} · </span> : null}
            {o.label || '—'}
          </li>
        ))}
        {shown.length === 0 ? <li className="disabled">No match</li> : null}
      </ul>
    </div>
  );
}

export default function HandoffViewer({ applicationId, onClose, fill = false }) {
  const [frame, setFrame] = useState(null);
  const [size, setSize] = useState({ width: 1280, height: 800 });
  const [conn, setConn] = useState('connecting'); // socket state
  const [remote, setRemote] = useState({ state: null, message: null }); // browser state
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [popup, setPopup] = useState(null);
  const [imgBox, setImgBox] = useState({ width: 0, height: 0 });
  const wsRef = useRef(null);
  const imgRef = useRef(null);
  const screenRef = useRef(null);
  const sizeRef = useRef(size);
  const pointerRef = useRef(null); // last mouse position, in page pixels
  const pendingRef = useRef({ dx: 0, dy: 0, timer: null });
  const moveRef = useRef({ last: 0, timer: null, pos: null });
  const downRef = useRef(null); // button held down (for drags)
  sizeRef.current = size;

  // Connect, and reconnect with a fresh ticket whenever the socket drops.
  useEffect(() => {
    let stopped = false;
    let timer = null;
    let ws = null;
    async function connect() {
      setConn('connecting');
      try {
        const { ticket } = await api(`/applications/${applicationId}/handoff-ticket`, { method: 'POST' });
        if (stopped) return;
        const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
        ws = new WebSocket(`${proto}://${window.location.host}/ws/handoff?ticket=${encodeURIComponent(ticket)}`);
        wsRef.current = ws;
        ws.onopen = () => setConn('open');
        ws.onclose = (e) => {
          wsRef.current = null;
          if (stopped) return;
          if (e.code === 4404) {
            setConn('gone');
            return;
          }
          setConn('connecting');
          timer = setTimeout(connect, 2000);
        };
        ws.onmessage = (e) => {
          const msg = JSON.parse(e.data);
          if (msg.type === 'frame') {
            setFrame(`data:image/jpeg;base64,${msg.data}`);
            if (msg.width && msg.height) setSize({ width: msg.width, height: msg.height });
          } else if (msg.type === 'status') setRemote({ state: msg.state, message: msg.message });
          else if (msg.type === 'page') setUrl(msg.url);
          else if (msg.type === 'select') setPopup(msg);
          else if (msg.type === 'error') setRemote({ state: 'error', message: msg.message });
        };
      } catch {
        if (!stopped) timer = setTimeout(connect, 4000);
      }
    }
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(pendingRef.current.timer);
      clearTimeout(moveRef.current.timer);
      if (ws) ws.close();
    };
  }, [applicationId]);

  const send = useCallback((msg) => wsRef.current && wsRef.current.readyState === 1 && wsRef.current.send(JSON.stringify(msg)), []);

  // Screen pixels -> page pixels of the automated browser (clamped to the page).
  const toPage = useCallback((clientX, clientY, clamp = false) => {
    const img = imgRef.current;
    if (!img) return null;
    const r = img.getBoundingClientRect();
    let x = ((clientX - r.left) / r.width) * sizeRef.current.width;
    let y = ((clientY - r.top) / r.height) * sizeRef.current.height;
    if (clamp) {
      x = Math.max(0, Math.min(sizeRef.current.width, x));
      y = Math.max(0, Math.min(sizeRef.current.height, y));
    }
    return { x: Math.round(x), y: Math.round(y) };
  }, []);

  // ---- scrolling
  const flushScroll = useCallback(() => {
    const p = pendingRef.current;
    p.timer = null;
    const clamp = (v) => Math.round(Math.max(-MAX_STEP, Math.min(MAX_STEP, v)));
    if (!p.dx && !p.dy) return;
    const msg = { type: 'scroll', deltaX: clamp(p.dx), deltaY: clamp(p.dy) };
    if (pointerRef.current) Object.assign(msg, pointerRef.current);
    p.dx -= msg.deltaX;
    p.dy -= msg.deltaY;
    send(msg);
    if (p.dx || p.dy) p.timer = setTimeout(flushScroll, FLUSH_MS);
  }, [send]);

  const queueScroll = useCallback(
    (dx, dy) => {
      const p = pendingRef.current;
      p.dx += dx;
      p.dy += dy;
      if (!p.timer) p.timer = setTimeout(flushScroll, FLUSH_MS);
    },
    [flushScroll]
  );

  // React's onWheel is passive (cannot stop this page from scrolling), so a
  // native non-passive listener is used instead.
  useEffect(() => {
    const el = screenRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      e.stopPropagation();
      setPopup(null);
      const img = imgRef.current;
      const scale = img && img.clientHeight ? sizeRef.current.height / img.clientHeight : 1;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? (img ? img.clientHeight : 800) : 1; // lines / pages -> px
      const pos = toPage(e.clientX, e.clientY);
      if (pos) pointerRef.current = pos;
      queueScroll(e.deltaX * unit * scale, e.deltaY * unit * scale);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [queueScroll, toPage]);

  // ---- mouse: press, drag, release, hover
  const sendMove = useCallback(() => {
    const m = moveRef.current;
    m.timer = null;
    if (!m.pos) return;
    m.last = Date.now();
    send({ type: 'mouse', action: 'move', ...m.pos });
    m.pos = null;
  }, [send]);

  function onMouseMove(e) {
    const pos = toPage(e.clientX, e.clientY, true);
    if (!pos) return;
    pointerRef.current = pos;
    const m = moveRef.current;
    m.pos = pos;
    if (!m.timer) m.timer = setTimeout(sendMove, Math.max(0, MOVE_MS - (Date.now() - m.last)));
  }

  function onMouseDown(e) {
    e.preventDefault(); // no image drag / text selection in this app
    screenRef.current?.focus({ preventScroll: true });
    setPopup(null);
    const pos = toPage(e.clientX, e.clientY, true);
    if (!pos) return;
    clearTimeout(moveRef.current.timer);
    moveRef.current.timer = null;
    const button = BUTTONS[e.button] || 'left';
    const clickCount = Math.min(3, Math.max(1, e.detail || 1));
    downRef.current = { button, clickCount };
    send({ type: 'mouse', action: 'down', button, clickCount, ...pos });
    // Release even if the pointer leaves the view while dragging.
    const up = (ev) => {
      window.removeEventListener('mouseup', up);
      const p = toPage(ev.clientX, ev.clientY, true) || pos;
      const held = downRef.current || { button, clickCount };
      downRef.current = null;
      send({ type: 'mouse', action: 'up', ...held, ...p });
    };
    window.addEventListener('mouseup', up);
  }

  // ---- keyboard and paste
  function onKeyDown(e) {
    if (e.isComposing) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const mods = [];
    if (e.shiftKey) mods.push('Shift');
    if (ctrl) mods.push('Control');
    if (e.altKey) mods.push('Alt');
    const k = e.key;
    if (ctrl && k.toLowerCase() === 'v') return; // the paste event carries the text
    if (ctrl && SHORTCUTS.has(k.toLowerCase())) {
      send({ type: 'key', key: k.toLowerCase(), modifiers: mods });
      e.preventDefault();
    } else if (k.length === 1 && !ctrl && !e.altKey) {
      send({ type: 'type', text: k });
      e.preventDefault();
    } else if (SPECIAL.has(k)) {
      send({ type: 'key', key: k, modifiers: mods });
      e.preventDefault(); // keeps Tab / arrows / PageDown in the portal page
    }
  }

  function onPaste(e) {
    const t = e.clipboardData?.getData('text/plain');
    if (!t) return;
    e.preventDefault();
    for (let i = 0; i < t.length; i += 2000) send({ type: 'type', text: t.slice(i, i + 2000), paste: true });
  }

  // Track the picture's on-screen width (for placing the dropdown popup).
  useEffect(() => {
    const img = imgRef.current;
    if (!img || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setImgBox({ width: img.clientWidth, height: img.clientHeight }));
    ro.observe(img);
    return () => ro.disconnect();
  }, [frame !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  const pageStep = size.height * 0.8;
  const live = conn === 'open' && remote.state === 'live';
  const label = conn === 'gone' ? 'not available' : conn !== 'open' ? 'connecting…' : remote.state === 'live' ? 'live' : remote.state === 'waiting' ? 'waiting' : 'connecting…';
  const notice = conn === 'gone' ? remote.message || 'This application is not available.' : conn === 'open' && remote.state !== 'live' ? remote.message : conn !== 'open' ? 'Connecting to the live browser…' : null;
  const scale = imgBox.width && size.width ? imgBox.width / size.width : 0;

  return (
    <div className={`handoff ${fill ? 'handoff-fill' : ''}`}>
      <div className="handoff-bar">
        <span className={`dot dot-${live ? 'live' : 'off'}`} /> Live browser — {label}
        <span className="muted small handoff-url" title={url}>
          {url}
        </span>
        <button type="button" className="link" onClick={() => send({ type: 'refresh-frame' })}>
          Refresh view
        </button>
        {onClose ? (
          <button type="button" className="link" onClick={onClose}>
            Hide
          </button>
        ) : null}
      </div>
      <div className="handoff-body">
        <div
          className="handoff-screen"
          ref={screenRef}
          tabIndex={0}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          style={{ overscrollBehavior: 'contain', touchAction: 'none' }}
          title="Click into the page and use it like a normal browser"
        >
          {frame ? (
            <div className="handoff-frame">
              <img
                ref={imgRef}
                src={frame}
                alt="Live view of the company portal"
                onMouseDown={onMouseDown}
                onMouseMove={onMouseMove}
                onContextMenu={(e) => e.preventDefault()}
                onLoad={(e) => setImgBox({ width: e.currentTarget.clientWidth, height: e.currentTarget.clientHeight })}
                draggable={false}
                className={live ? '' : 'stale'}
              />
              {popup && scale ? (
                <SelectPopup
                  popup={popup}
                  scale={scale}
                  viewHeight={imgBox.height}
                  onClose={() => setPopup(null)}
                  onPick={(index) => {
                    send({ type: 'select-option', token: popup.token, index });
                    setPopup(null);
                    screenRef.current?.focus({ preventScroll: true });
                  }}
                />
              ) : null}
              {notice ? <div className="handoff-notice">{notice}</div> : null}
            </div>
          ) : (
            <p className="handoff-waiting">{notice || 'Waiting for the first picture…'}</p>
          )}
        </div>
        <div className="handoff-scroll" aria-label="Scroll the portal page">
          <button type="button" title="Top of page" onClick={() => send({ type: 'scroll-to', position: 'top' })}>
            ⤒
          </button>
          <button type="button" title="Scroll up" onClick={() => queueScroll(0, -pageStep)}>
            ▲
          </button>
          <button type="button" title="Scroll down" onClick={() => queueScroll(0, pageStep)}>
            ▼
          </button>
          <button type="button" title="Bottom of page" onClick={() => send({ type: 'scroll-to', position: 'bottom' })}>
            ⤓
          </button>
        </div>
      </div>
      {!fill ? (
        <form
          className="row handoff-type"
          onSubmit={(e) => {
            e.preventDefault();
            if (text) send({ type: 'type', text, paste: true });
            setText('');
          }}
        >
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Click a field above, then type here (or type directly on the view)" autoComplete="off" />
          <button type="submit" className="btn btn-secondary">
            Type
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => send({ type: 'key', key: 'Enter' })}>
            Enter
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => send({ type: 'key', key: 'Backspace' })}>
            ⌫
          </button>
        </form>
      ) : null}
      <p className="muted small">
        Click into the page and use it like a normal browser: type, paste (Ctrl+V), select all (Ctrl+A), drag, scroll. Anything you or the bot do shows up in every open view. Only you can see and control this browser; Job Maxxxing never solves
        verification challenges for you.
      </p>
    </div>
  );
}
