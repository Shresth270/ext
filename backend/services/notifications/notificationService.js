const { Notification } = require('../../models');
const { publishToUser } = require('../events/eventBus');

async function notify(userId, { applicationId = null, type, title, message }) {
  const doc = await Notification.create({ user: userId, application: applicationId, type, title, message });
  publishToUser(userId, 'notification', { id: doc._id, applicationId, type, title, message, createdAt: doc.createdAt });
  return doc;
}

async function list(userId, { unreadOnly = false, limit = 50 } = {}) {
  const q = { user: userId };
  if (unreadOnly) q.readAt = null;
  return Notification.find(q).sort({ createdAt: -1 }).limit(Math.min(limit, 200)).lean();
}

async function markRead(userId, ids) {
  const q = { user: userId, readAt: null };
  if (ids && ids.length) q._id = { $in: ids };
  const r = await Notification.updateMany(q, { $set: { readAt: new Date() } });
  return r.modifiedCount;
}

module.exports = { notify, list, markRead };
