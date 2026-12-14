// In-process publish/subscribe used for live progress updates.
// Services call publishToUser(); the SSE controller subscribes per user and
// forwards events to that user's open browser tabs only.
//
// For several backend instances this would be swapped for Redis pub/sub; the
// interface (publishToUser / subscribeUser) stays the same.
const { EventEmitter } = require('events');
const { redact } = require('../../utils/redact');

const emitter = new EventEmitter();
emitter.setMaxListeners(1000);

function channel(userId) {
  return `user:${String(userId)}`;
}

function publishToUser(userId, type, data) {
  // Defence in depth: events go to the browser, so strip secrets again.
  emitter.emit(channel(userId), { type, data: redact(data), at: new Date().toISOString() });
}

function subscribeUser(userId, handler) {
  const ch = channel(userId);
  emitter.on(ch, handler);
  return () => emitter.off(ch, handler);
}

module.exports = { publishToUser, subscribeUser };
