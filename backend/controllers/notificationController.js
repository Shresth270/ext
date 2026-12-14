const notifications = require('../services/notifications/notificationService');

async function list(req, res) {
  res.json({ notifications: await notifications.list(req.user._id, { unreadOnly: req.query.unread === 'true' }) });
}

async function markRead(req, res) {
  res.json({ updated: await notifications.markRead(req.user._id, req.body.ids) });
}

module.exports = { list, markRead };
