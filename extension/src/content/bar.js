// The small Job Maxxxing bar shown on the page after Start automation:
// counts, "Next empty field", "Fill again" and "Store new field values to
// memory". It lives in a shadow root so the site's styles cannot change it,
// and its styles are a constructed stylesheet so the site's CSP cannot block
// them.
const CSS_TEXT = `
:host { all: initial; }
.bar { position: fixed; right: 16px; bottom: 16px; z-index: 2147483646; width: 340px; box-sizing: border-box;
  font: 13px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1c2024; background: #fff;
  border: 1px solid #d9dde3; border-radius: 12px; box-shadow: 0 10px 30px rgba(15, 23, 42, .18); overflow: hidden; }
.head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; background: #0f172a; color: #fff; }
.logo { width: 20px; height: 20px; border-radius: 5px; background: #22c55e; color: #0f172a; font-weight: 800; font-size: 11px;
  display: grid; place-items: center; letter-spacing: -.5px; }
.title { font-weight: 650; flex: 1; }
.icon { all: unset; cursor: pointer; color: #cbd5e1; padding: 2px 6px; border-radius: 6px; font-size: 14px; }
.icon:hover { background: rgba(255,255,255,.12); color: #fff; }
.body { padding: 10px 12px 12px; }
.counts { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; margin-bottom: 10px; }
.chip { display: flex; align-items: center; gap: 7px; padding: 6px 8px; border-radius: 8px; background: #f6f7f9; font-variant-numeric: tabular-nums; }
.chip b { font-size: 15px; }
.dot { width: 10px; height: 10px; border-radius: 3px; flex: none; }
.req { background: #e5484d; } .opt { background: #f5b400; } .bot { background: #30a46c; } .user { background: #3b82f6; }
.btns { display: flex; flex-direction: column; gap: 6px; }
.row { display: flex; gap: 6px; }
button.b { all: unset; box-sizing: border-box; cursor: pointer; text-align: center; padding: 8px 10px; border-radius: 8px;
  font-weight: 600; border: 1px solid #d9dde3; background: #fff; color: #1c2024; flex: 1; }
button.b:hover { background: #f1f3f5; }
button.b.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
button.b.primary:hover { background: #1d4ed8; }
button.b:disabled { opacity: .55; cursor: default; }
.msg { margin-top: 10px; padding: 8px 10px; border-radius: 8px; background: #f6f7f9; color: #3a4049; }
.msg.ok { background: #e9f8ef; color: #18794e; } .msg.warn { background: #fff7e0; color: #8a5a00; } .msg.err { background: #fdecec; color: #b42318; }
.msg:empty { display: none; }
.foot { margin-top: 10px; color: #6b7280; font-size: 12px; }
.mini .body { display: none; }
`;

function createBar({ onStart, onStore, onNext, onClose }) {
  const host = document.createElement('jm-bar');
  host.setAttribute('data-jm-ui', '1');
  const root = host.attachShadow({ mode: 'open' });
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS_TEXT);
    root.adoptedStyleSheets = [sheet];
  } catch {
    const st = document.createElement('style');
    st.textContent = CSS_TEXT;
    root.appendChild(st);
  }
  root.innerHTML += `
  <div class="bar" part="bar">
    <div class="head"><div class="logo">JM</div><div class="title">Job Maxxxing</div>
      <button class="icon" data-a="min" title="Minimise">–</button><button class="icon" data-a="close" title="Close">×</button></div>
    <div class="body">
      <div class="counts">
        <div class="chip"><span class="dot bot"></span><span><b data-c="filled">0</b> filled</span></div>
        <div class="chip"><span class="dot req"></span><span><b data-c="required">0</b> required, empty</span></div>
        <div class="chip"><span class="dot user"></span><span><b data-c="user">0</b> by you</span></div>
        <div class="chip"><span class="dot opt"></span><span><b data-c="optional">0</b> optional, empty</span></div>
      </div>
      <div class="btns">
        <div class="row"><button class="b" data-a="next">Next empty field</button><button class="b" data-a="start">Fill again</button></div>
        <button class="b primary" data-a="store">Store new field values to memory</button>
      </div>
      <div class="msg" data-m></div>
      <div class="foot">New fields that appear when you open a section or press Add are filled too. Tick declarations yourself, check the form, then press the site's Submit button.</div>
    </div>
  </div>`;
  const $ = (s) => root.querySelector(s);
  const bar = $('.bar');
  root.addEventListener('click', (e) => {
    if (!e.isTrusted) return; // only your clicks, never the page's scripts
    const a = e.target.closest('[data-a]');
    if (!a) return;
    const act = a.getAttribute('data-a');
    if (act === 'min') bar.classList.toggle('mini');
    else if (act === 'close') onClose();
    else if (act === 'start') onStart();
    else if (act === 'store') onStore();
    else if (act === 'next') onNext();
  });
  document.documentElement.appendChild(host);

  return {
    host,
    setCounts(c) {
      for (const k of ['filled', 'required', 'user', 'optional']) $(`[data-c="${k}"]`).textContent = String(c[k] || 0);
    },
    message(text, tone = '') {
      const m = $('[data-m]');
      m.className = `msg ${tone}`;
      m.textContent = text || '';
    },
    busy(on) {
      root.querySelectorAll('button.b').forEach((b) => {
        b.disabled = on;
      });
    },
    remove() {
      host.remove();
    },
  };
}

module.exports = { createBar };
