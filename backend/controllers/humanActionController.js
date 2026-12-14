const actions = require('../services/application/applicationActionsService');
const { HumanAction } = require('../models');
const { toClient } = require('../services/browser/humanHandoffService');

async function respond(req, res) {
  // req.body may contain a password or OTP: it is passed straight to the
  // service and never logged or stored.
  await actions.respond(req.user._id, req.params.id, req.body);
  res.setHeader('Cache-Control', 'no-store');
  res.status(202).json({ accepted: true });
}

async function listPending(req, res) {
  const items = await HumanAction.find({ user: req.user._id, status: 'PENDING' }).sort({ createdAt: -1 }).limit(50);
  res.json({ actions: items.map(toClient) });
}

module.exports = { respond, listPending };
