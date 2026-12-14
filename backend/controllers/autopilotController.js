const autopilot = require('../services/autopilot/autopilotService');
const memory = require('../services/memory/learnedAnswerService');
const vault = require('../services/security/credentialVault');
const AppError = require('../utils/AppError');
const { CompanyAccount } = require('../models');

async function getSettings(req, res) {
  res.json(await autopilot.getSettings(req.user._id));
}

async function updateSettings(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.json(await autopilot.updateSettings(req.user._id, req.body));
}

async function listMemory(req, res) {
  res.json({ answers: await memory.list(req.user._id) });
}

async function updateMemory(req, res) {
  const answer = await memory.update(req.user._id, req.params.id, req.body);
  if (!answer) throw AppError.notFound('Saved answer');
  res.json({ answer });
}

async function deleteMemory(req, res) {
  if (!(await memory.remove(req.user._id, req.params.id))) throw AppError.notFound('Saved answer');
  res.status(204).end();
}

async function listPortalAccounts(req, res) {
  res.json({ accounts: await CompanyAccount.find({ user: req.user._id }).sort({ updatedAt: -1 }) });
}

// Owner-only: show a saved portal password (e.g. one generated because the
// portal rejected the default password).
async function revealPortalPassword(req, res) {
  const account = await CompanyAccount.findOne({ _id: req.params.id, user: req.user._id }).select('+encryptedPassword');
  if (!account || !account.encryptedPassword) throw AppError.notFound('Saved password');
  res.setHeader('Cache-Control', 'no-store');
  res.json({ password: vault.decrypt(account.encryptedPassword, `${req.user._id}:${account.portalHost}`) });
}

module.exports = { getSettings, updateSettings, listMemory, updateMemory, deleteMemory, listPortalAccounts, revealPortalPassword };
