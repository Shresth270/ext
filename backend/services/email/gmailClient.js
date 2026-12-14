// Minimal Gmail REST client (gmail.readonly). Confirmation tracking reads
// only METADATA (From, Subject, Date) and the snippet. Autopilot reads the
// text of a portal's verification email to find a code or link; that text is
// used in memory and never stored or logged.
const { getAccessToken } = require('./gmailOAuthService');

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';

let fetchImpl = (...args) => fetch(...args);
function setFetch(fn) {
  fetchImpl = fn;
}

async function api(token, path) {
  const res = await fetchImpl(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 401 || res.status === 403) {
    const err = new Error('Gmail authorization failed');
    err.code = 'GMAIL_AUTH_FAILED';
    throw err;
  }
  if (!res.ok) throw new Error(`Gmail API ${res.status}`);
  return res.json();
}

function header(msg, name) {
  const h = (msg.payload?.headers || []).find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h ? h.value : null;
}

/**
 * Search messages and return light metadata objects.
 * @returns {Promise<Array<{id, from, subject, date: Date, snippet}>>|null} null when not connected
 */
async function searchMessages(userId, query, max = 20) {
  const token = await getAccessToken(userId);
  if (!token) return null;
  const list = await api(token, `/messages?q=${encodeURIComponent(query)}&maxResults=${Math.min(max, 50)}`);
  const out = [];
  for (const m of list.messages || []) {
    const msg = await api(token, `/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`);
    out.push({
      id: msg.id,
      from: header(msg, 'From'),
      subject: header(msg, 'Subject'),
      date: msg.internalDate ? new Date(Number(msg.internalDate)) : new Date(header(msg, 'Date')),
      snippet: msg.snippet || '',
    });
  }
  return out;
}

function decodePart(data) {
  return Buffer.from(String(data).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

// Plain text of one message (HTML parts are stripped to text). Max 50 KB.
async function getMessageText(userId, id) {
  const token = await getAccessToken(userId);
  if (!token) return null;
  const msg = await api(token, `/messages/${encodeURIComponent(id)}?format=full`);
  const plain = [];
  const html = [];
  const walk = (part) => {
    if (!part) return;
    if (part.body?.data) {
      if (/text\/plain/i.test(part.mimeType || '')) plain.push(decodePart(part.body.data));
      else if (/text\/html/i.test(part.mimeType || '')) html.push(decodePart(part.body.data));
    }
    (part.parts || []).forEach(walk);
  };
  walk(msg.payload);
  let text = plain.join('\n');
  if (!text && html.length) {
    // Keep link targets: <a href="X">Y</a> -> "Y X"
    text = html
      .join('\n')
      .replace(/<a\s[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, ' $2 $1 ')
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&');
  }
  return (text || msg.snippet || '').slice(0, 50000);
}

module.exports = { searchMessages, getMessageText, setFetch };
