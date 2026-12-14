// Server-Sent Events: one long-lived HTTP response per browser tab. The
// client first gets a single-use ticket (authenticated POST), then opens
// GET /api/stream?ticket=... . Events are only those for this user.
const { issueTicket, redeemTicket } = require('../services/events/streamTicketService');
const { subscribeUser } = require('../services/events/eventBus');
const AppError = require('../utils/AppError');

async function ticket(req, res) {
  res.json(issueTicket({ userId: req.user._id, purpose: 'sse' }));
}

function stream(req, res, next) {
  const data = redeemTicket(req.query.ticket, 'sse');
  if (!data) return next(AppError.unauthorized('Stream ticket missing or expired'));
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(`event: ready\ndata: {}\n\n`);
  const unsubscribe = subscribeUser(data.userId, (evt) => {
    res.write(`event: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`);
  });
  const heartbeat = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
  return undefined;
}

module.exports = { ticket, stream };
