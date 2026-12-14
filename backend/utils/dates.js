// Profile dates are stored as plain "YYYY-MM-DD" strings so they never shift
// with time zones. Portals want many different formats, so we detect the
// expected format from the field (input type, placeholder, hint text) and
// convert. If the format cannot be detected, the caller must NOT guess.

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parseIsoDate(value) {
  if (!value) return null;
  const m = ISO_RE.exec(String(value).trim());
  if (!m) return null;
  const [, y, mo, d] = m.map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return { y, m: mo, d };
}

// Returns a canonical format token like "dd/MM/yyyy", or null when unknown.
function detectDateFormat({ inputType, placeholder, hint, pattern } = {}) {
  if (inputType === 'date') return 'yyyy-MM-dd';
  if (inputType === 'month') return 'yyyy-MM';
  const sources = [placeholder, hint, pattern].filter(Boolean).map((s) => String(s));
  for (const raw of sources) {
    const s = raw.toLowerCase();
    if (/dd\s*\/\s*mm\s*\/\s*yyyy/.test(s)) return 'dd/MM/yyyy';
    if (/mm\s*\/\s*dd\s*\/\s*yyyy/.test(s)) return 'MM/dd/yyyy';
    if (/yyyy\s*-\s*mm\s*-\s*dd/.test(s)) return 'yyyy-MM-dd';
    if (/dd\s*-\s*mm\s*-\s*yyyy/.test(s)) return 'dd-MM-yyyy';
    if (/dd\s*-\s*mmm\s*-\s*yyyy/.test(s)) return 'dd-MMM-yyyy';
    if (/dd\s*\.\s*mm\s*\.\s*yyyy/.test(s)) return 'dd.MM.yyyy';
    if (/mm\s*\/\s*yyyy/.test(s)) return 'MM/yyyy';
  }
  return null;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function formatDate(isoValue, format) {
  const p = parseIsoDate(isoValue);
  if (!p || !format) return null;
  switch (format) {
    case 'yyyy-MM-dd':
      return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
    case 'yyyy-MM':
      return `${p.y}-${pad(p.m)}`;
    case 'dd/MM/yyyy':
      return `${pad(p.d)}/${pad(p.m)}/${p.y}`;
    case 'MM/dd/yyyy':
      return `${pad(p.m)}/${pad(p.d)}/${p.y}`;
    case 'dd-MM-yyyy':
      return `${pad(p.d)}-${pad(p.m)}-${p.y}`;
    case 'dd-MMM-yyyy':
      return `${pad(p.d)}-${MONTHS[p.m - 1]}-${p.y}`;
    case 'dd.MM.yyyy':
      return `${pad(p.d)}.${pad(p.m)}.${p.y}`;
    case 'MM/yyyy':
      return `${pad(p.m)}/${p.y}`;
    default:
      return null;
  }
}

// Whole months between two ISO dates (end defaults to today).
function monthsBetween(startIso, endIso) {
  const s = parseIsoDate(startIso);
  if (!s) return null;
  let e = parseIsoDate(endIso);
  if (!e) {
    const now = new Date();
    e = { y: now.getUTCFullYear(), m: now.getUTCMonth() + 1, d: now.getUTCDate() };
  }
  let months = (e.y - s.y) * 12 + (e.m - s.m);
  if (e.d < s.d) months -= 1;
  return Math.max(0, months);
}

module.exports = { parseIsoDate, detectDateFormat, formatDate, monthsBetween, ISO_RE };
