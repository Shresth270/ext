// Short-lived, single-use tickets for EventSource (SSE) and WebSocket
// connections.
//
// Why: browsers cannot set an Authorization header on EventSource or
// WebSocket. Putting the long-lived JWT in the URL would leak it into proxy
// and server logs. Instead the client makes an authenticated POST to get a
// random ticket that is valid for 60 seconds, can be used once, and is bound
// to one user (and, for the live browser handoff, one application).
const crypto = require('crypto');

const TTL_MS = 60 * 1000;
const tickets = new Map(); // ticket -> { userId, purpose, applicationId, expiresAt }

function issueTicket({ userId, purpose, applicationId = null }) {
  const ticket = crypto.randomBytes(24).toString('base64url');
  tickets.set(ticket, { userId: String(userId), purpose, applicationId: applicationId ? String(applicationId) : null, expiresAt: Date.now() + TTL_MS });
  return { ticket, expiresInSeconds: TTL_MS / 1000 };
}

// Returns the ticket data and deletes it (single use), or null.
function redeemTicket(ticket, purpose) {
  if (!ticket || typeof ticket !== 'string') return null;
  const data = tickets.get(ticket);
  if (!data) return null;
  tickets.delete(ticket);
  if (data.expiresAt < Date.now() || data.purpose !== purpose) return null;
  return data;
}

// Housekeeping so the map cannot grow without bound.
setInterval(() => {
  const now = Date.now();
  for (const [t, d] of tickets) if (d.expiresAt < now) tickets.delete(t);
}, 30 * 1000).unref();

module.exports = { issueTicket, redeemTicket };
