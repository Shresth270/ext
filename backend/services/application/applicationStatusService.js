// The only place that changes an application's stage. Every change is
// written to stageHistory, published live to the user's browser (SSE), and
// counts are always recomputed from real ApplicationField documents.
const { Application, ApplicationField, HumanAction } = require('../../models');
const { STAGES } = require('../../models/enums');
const { publishToUser } = require('../events/eventBus');
const { messageFor } = require('../../utils/errorCodes');
const logger = require('../../config/logger');

async function recomputeCounts(applicationId) {
  const fields = await ApplicationField.find({ application: applicationId, phase: 'APPLICATION' }, 'status required skippedByUser').lean();
  const pendingActions = await HumanAction.countDocuments({ application: applicationId, status: 'PENDING' });
  const counts = {
    detected: fields.length,
    filled: fields.filter((f) => f.status === 'FILLED').length,
    blank: fields.filter((f) => f.status !== 'FILLED').length,
    requiredNeedingInput: fields.filter((f) => f.status !== 'FILLED' && f.required === true && !f.skippedByUser).length,
    optionalBlank: fields.filter((f) => f.status !== 'FILLED' && f.required !== true).length,
    needsConfirmation: fields.filter((f) => f.status === 'NEEDS_USER_CONFIRMATION').length,
    // Same rule as formValidator.readinessProblems: what blocks submission.
    needsAttention: fields.filter(
      (f) => !f.skippedByUser && (['VALIDATION_ERROR', 'NEEDS_USER_CONFIRMATION'].includes(f.status) || (['NEEDS_USER_INPUT', 'AMBIGUOUS_MAPPING', 'UNSUPPORTED_FIELD'].includes(f.status) && f.required !== false))
    ).length,
    manualActions: pendingActions,
  };
  await Application.updateOne({ _id: applicationId }, { $set: { counts } });
  return counts;
}

function summary(app) {
  return {
    id: app._id,
    stage: app.stage,
    companyName: app.companyName,
    jobTitle: app.jobTitle,
    counts: app.counts,
    accountStatus: app.accountStatus,
    accountVerified: app.accountVerified,
    submissionStatus: app.submissionStatus,
    emailStatus: app.emailStatus,
    lastError: app.lastError,
    running: app.running,
    portalReference: app.portalReference,
    autopilotLog: (app.autopilotLog || []).slice(-10),
    updatedAt: app.updatedAt,
  };
}

async function publish(app) {
  publishToUser(app.user, 'application.updated', summary(app));
}

/**
 * Move to a new stage. `outcome` marks how the PREVIOUS stage ended.
 */
async function setStage(app, stage, { note = null, previousOutcome = 'COMPLETED', resumeStage } = {}) {
  if (!STAGES.includes(stage)) throw new Error(`Unknown stage ${stage}`);
  const history = [];
  if (app.stage && app.stage !== stage) history.push({ stage: app.stage, at: new Date(), outcome: previousOutcome });
  history.push({ stage, at: new Date(), note, outcome: 'ENTERED' });
  const set = { stage };
  if (resumeStage !== undefined) set.resumeStage = resumeStage;
  const updated = await Application.findByIdAndUpdate(app._id, { $set: set, $push: { stageHistory: { $each: history } } }, { new: true });
  Object.assign(app, { stage: updated.stage, resumeStage: updated.resumeStage, stageHistory: updated.stageHistory });
  logger.info('Stage changed', { applicationId: String(app._id), stage, note });
  await recomputeCounts(app._id);
  const fresh = await Application.findById(app._id);
  await publish(fresh);
  return fresh;
}

async function recordError(app, code, extraMessage) {
  const message = extraMessage ? `${messageFor(code)} ${extraMessage}`.slice(0, 500) : messageFor(code);
  await Application.updateOne({ _id: app._id }, { $set: { lastError: { code, message, at: new Date() } } });
  app.lastError = { code, message, at: new Date() };
}

async function clearError(app) {
  await Application.updateOne({ _id: app._id }, { $set: { lastError: { code: null, message: null, at: null } } });
  app.lastError = { code: null, message: null, at: null };
}

async function update(app, set) {
  const updated = await Application.findByIdAndUpdate(app._id, { $set: set }, { new: true });
  Object.assign(app, set);
  await publish(updated);
  return updated;
}

// A line in the application's autopilot log ("Entered the code from Gmail").
async function log(app, message) {
  const updated = await Application.findByIdAndUpdate(app._id, { $push: { autopilotLog: { $each: [{ at: new Date(), message }], $slice: -50 } } }, { new: true });
  if (updated) await publish(updated);
  return updated;
}

module.exports = { setStage, recordError, clearError, recomputeCounts, publish, update, summary, log };
