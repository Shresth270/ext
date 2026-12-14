// HTTP layer for Job Maxxxing's own accounts. Controllers only translate
// HTTP <-> service calls; business logic lives in services/.
const authService = require('../services/auth/authService');
const { User } = require('../models');

async function register(req, res) {
  const { user, token } = await authService.register(req.body);
  res.status(201).json({ user, token });
}

async function login(req, res) {
  const { user, token } = await authService.login(req.body);
  res.json({ user, token });
}

async function me(req, res) {
  res.json({ user: req.user });
}

async function logoutEverywhere(req, res) {
  await authService.logoutEverywhere(req.user._id);
  res.status(204).end();
}

async function updateSettings(req, res) {
  const set = {};
  for (const [k, v] of Object.entries(req.body)) if (v !== undefined) set[`settings.${k}`] = v;
  const user = await User.findByIdAndUpdate(req.user._id, { $set: set }, { new: true });
  res.json({ user });
}

module.exports = { register, login, me, logoutEverywhere, updateSettings };
