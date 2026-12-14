// Creates and resolves HumanAction records — the "pause and ask the user"
// half of the workflow. The live-browser streaming itself is in
// ws/handoffSocket.js; this file is the bookkeeping.
const env = require('../../config/env');
const { HumanAction, User } = require('../../models');
const { publishToUser } = require('../events/eventBus');
const { notify } = require('../notifications/notificationService');
const AppError = require('../../utils/AppError');

// Live-browser tasks (CAPTCHA, sign-in) expire; decisions wait indefinitely.
const EXPIRING = new Set(['COMPLETE_CHALLENGE', 'OTP', 'SIGN_IN', 'EMAIL_VERIFICATION']);

async function createAction(app, { type, title, instructions, payload = {}, requiresLiveBrowser = false }) {
  // Only one pending action of a type per application.
  const existing = await HumanAction.findOne({ application: app._id, type, status: 'PENDING' });
  if (existing) {
    existing.title = title;
    existing.instructions = instructions;
    existing.payload = payload;
    existing.stage = app.stage;
    existing.requiresLiveBrowser = requiresLiveBrowser;
    await existing.save();
    publishToUser(app.user, 'humanAction.updated', toClient(existing));
    return existing;
  }
  const previousAttempts = await HumanAction.countDocuments({ application: app._id, type });
  const action = await HumanAction.create({
    application: app._id,
    user: app.user,
    type,
    stage: app.stage,
    title,
    instructions,
    payload,
    requiresLiveBrowser,
    attempt: previousAttempts + 1,
    expiresAt: EXPIRING.has(type) ? new Date(Date.now() + env.HUMAN_ACTION_TIMEOUT_MINUTES * 60 * 1000) : null,
  });
  publishToUser(app.user, 'humanAction.created', toClient(action));
  const user = await User.findById(app.user).lean();
  if (!user || user.settings?.notifyOnHumanAction !== false) {
    await notify(app.user, { applicationId: app._id, type: 'HUMAN_ACTION_REQUIRED', title: `${app.companyName}: ${title}`, message: instructions.slice(0, 300) });
  }
  return action;
}

async function getPendingAction(userId, actionId) {
  const action = await HumanAction.findOne({ _id: actionId, user: userId });
  if (!action) throw AppError.notFound('Action');
  if (action.status !== 'PENDING') throw AppError.conflict('This action is no longer pending', 'ACTION_NOT_PENDING');
  if (action.expiresAt && action.expiresAt < new Date()) {
    action.status = 'EXPIRED';
    await action.save();
    throw AppError.conflict('This step expired. Retry verification from the application page.', 'HUMAN_ACTION_EXPIRED');
  }
  return action;
}

async function resolveAction(action, status, response = null, failureMessage = null) {
  action.status = status;
  action.response = response; // never contains secrets (callers pass safe data only)
  action.failureMessage = failureMessage;
  action.resolvedAt = new Date();
  await action.save();
  publishToUser(action.user, 'humanAction.updated', toClient(action));
  return action;
}

async function failAttempt(action, failureMessage) {
  // Keep it pending so the user can try again, but record why it failed.
  action.failureMessage = failureMessage;
  action.attempt += 1;
  if (action.expiresAt) action.expiresAt = new Date(Date.now() + env.HUMAN_ACTION_TIMEOUT_MINUTES * 60 * 1000);
  await action.save();
  publishToUser(action.user, 'humanAction.updated', toClient(action));
  return action;
}

async function cancelPending(applicationId, types) {
  const q = { application: applicationId, status: 'PENDING' };
  if (types) q.type = { $in: types };
  await HumanAction.updateMany(q, { $set: { status: 'CANCELLED', resolvedAt: new Date() } });
}

async function listForApplication(applicationId) {
  return HumanAction.find({ application: applicationId }).sort({ createdAt: -1 }).limit(50);
}

function toClient(a) {
  return {
    id: a._id,
    applicationId: a.application,
    type: a.type,
    status: a.status,
    stage: a.stage,
    title: a.title,
    instructions: a.instructions,
    payload: a.payload,
    failureMessage: a.failureMessage,
    attempt: a.attempt,
    requiresLiveBrowser: a.requiresLiveBrowser,
    expiresAt: a.expiresAt,
    createdAt: a.createdAt,
  };
}

// Called by the reaper job: expire live-browser steps nobody completed.
async function expireOverdue() {
  const overdue = await HumanAction.find({ status: 'PENDING', expiresAt: { $ne: null, $lt: new Date() } });
  for (const a of overdue) {
    a.status = 'EXPIRED';
    a.resolvedAt = new Date();
    await a.save();
    publishToUser(a.user, 'humanAction.updated', toClient(a));
  }
  return overdue;
}

module.exports = { createAction, getPendingAction, resolveAction, failAttempt, cancelPending, listForApplication, toClient, expireOverdue };
