// Creating applications and reading their history for the dashboard.
const { Application, ApplicationField, HumanAction, AutomationRun, Resume, JobOpportunity } = require('../../models');
const { cleanJobUrl, SESSION_ONLY_MESSAGE } = require('../browser/portalUrls');
const { WAITING_STAGES, TERMINAL_STAGES, STAGES } = require('../../models/enums');
const AppError = require('../../utils/AppError');
const { assertSafePortalUrl } = require('../../utils/urlGuard');
const { loadOwnedApplication } = require('./workflowContext');
const handoff = require('../browser/humanHandoffService');
const sessionManager = require('../browser/sessionManager');

async function assertOwnedDocs(userId, ids, category) {
  const list = ids.filter(Boolean);
  if (!list.length) return;
  const q = { _id: { $in: list }, user: userId };
  if (category) q.category = category;
  const n = await Resume.countDocuments(q);
  if (n !== list.length) throw AppError.badRequest('One of the selected documents was not found');
}

async function create(userId, body) {
  // Session tokens copied from the address bar are removed; a link that only
  // works in the user's own browser session is refused with what to copy instead.
  let cleaned;
  try {
    cleaned = cleanJobUrl(body.applicationUrl);
  } catch {
    cleaned = null; // not a URL: assertSafePortalUrl explains
  }
  if (cleaned?.sessionOnly) throw AppError.badRequest(SESSION_ONLY_MESSAGE, undefined, 'SESSION_ONLY_LINK');
  const url = await assertSafePortalUrl(cleaned ? cleaned.url.toString() : body.applicationUrl);
  await assertOwnedDocs(userId, [body.resumeId], 'RESUME');
  await assertOwnedDocs(userId, [body.coverLetterId], 'COVER_LETTER');
  await assertOwnedDocs(userId, body.additionalDocumentIds || []);
  if (body.jobOpportunityId && !(await JobOpportunity.exists({ _id: body.jobOpportunityId, user: userId }))) throw AppError.notFound('Job');
  const app = await Application.create({
    user: userId,
    companyName: body.companyName,
    jobTitle: body.jobTitle,
    applicationUrl: url.toString(),
    portalHost: url.hostname,
    adapterKey: body.adapterKey || 'auto',
    resume: body.resumeId || null,
    coverLetter: body.coverLetterId || null,
    additionalDocuments: body.additionalDocumentIds || [],
    jobOpportunity: body.jobOpportunityId || null,
    stageHistory: [{ stage: 'APPLICATION_CREATED', at: new Date(), outcome: 'ENTERED' }],
  });
  if (body.jobOpportunityId) await JobOpportunity.updateOne({ _id: body.jobOpportunityId }, { $set: { status: 'APPLYING', application: app._id } });
  return app;
}

async function updateDocuments(userId, applicationId, body) {
  const app = await loadOwnedApplication(userId, applicationId);
  if (app.submitAttemptedAt) throw AppError.conflict('Already sent to the portal', 'ALREADY_SUBMITTED');
  if (body.resumeId !== undefined) await assertOwnedDocs(userId, [body.resumeId], 'RESUME');
  if (body.coverLetterId !== undefined) await assertOwnedDocs(userId, [body.coverLetterId], 'COVER_LETTER');
  if (body.additionalDocumentIds) await assertOwnedDocs(userId, body.additionalDocumentIds);
  if (body.resumeId !== undefined) app.resume = body.resumeId;
  if (body.coverLetterId !== undefined) app.coverLetter = body.coverLetterId;
  if (body.additionalDocumentIds) app.additionalDocuments = body.additionalDocumentIds;
  await app.save();
  return app;
}

async function list(userId, { stage, page = 1, limit = 20 }) {
  const q = { user: userId };
  if (stage && STAGES.includes(stage)) q.stage = stage;
  const [items, total] = await Promise.all([
    Application.find(q, '-stageHistory -submittedSnapshot').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Application.countDocuments(q),
  ]);
  return { items, total, page, limit };
}

// Everything the live application page needs in one call.
async function detail(userId, applicationId) {
  const app = await loadOwnedApplication(userId, applicationId);
  const [fields, actions, runs] = await Promise.all([
    ApplicationField.find({ application: app._id }).sort({ phase: 1, createdAt: 1 }),
    handoff.listForApplication(app._id),
    AutomationRun.find({ application: app._id }).sort({ createdAt: -1 }).limit(10).lean(),
  ]);
  return {
    application: app.toJSON(),
    fields: fields.map((f) => f.toJSON()),
    actions: actions.map(handoff.toClient),
    runs,
    session: { active: sessionManager.has(app._id) },
    waiting: WAITING_STAGES.includes(app.stage),
    terminal: TERMINAL_STAGES.includes(app.stage),
  };
}

async function remove(userId, applicationId) {
  const app = await loadOwnedApplication(userId, applicationId);
  if (app.running) throw AppError.conflict('Stop the automation before deleting', 'ALREADY_RUNNING');
  await sessionManager.close(app._id, 'DELETED');
  await Promise.all([
    ApplicationField.deleteMany({ application: app._id }),
    HumanAction.deleteMany({ application: app._id }),
    AutomationRun.deleteMany({ application: app._id }),
  ]);
  await app.deleteOne();
}

async function dashboard(userId) {
  const apps = await Application.find({ user: userId }, 'stage submissionStatus emailStatus companyName jobTitle updatedAt counts lastError').sort({ updatedAt: -1 }).lean();
  const pendingActions = await HumanAction.find({ user: userId, status: 'PENDING' }).sort({ createdAt: -1 }).limit(20).populate('application', 'companyName jobTitle').lean();
  const count = (pred) => apps.filter(pred).length;
  return {
    totals: {
      applications: apps.length,
      inProgress: count((a) => !TERMINAL_STAGES.includes(a.stage) && !['SUBMISSION_CONFIRMED', 'AWAITING_CONFIRMATION_EMAIL', 'APPLICATION_OUTCOME_UNKNOWN'].includes(a.stage)),
      waitingForYou: count((a) => WAITING_STAGES.includes(a.stage)),
      submitted: count((a) => ['SUBMISSION_CONFIRMED_BY_PORTAL', 'CONFIRMATION_EMAIL_RECEIVED'].includes(a.submissionStatus)),
      confirmationEmails: count((a) => a.emailStatus === 'CONFIRMATION_EMAIL_RECEIVED'),
      outcomeUnknown: count((a) => a.submissionStatus === 'SUBMISSION_OUTCOME_UNKNOWN'),
      failed: count((a) => ['APPLICATION_FAILED', 'APPLICATION_BLOCKED'].includes(a.stage)),
    },
    recent: apps.slice(0, 8),
    pendingActions: pendingActions.map((a) => ({ id: a._id, type: a.type, title: a.title, application: a.application, createdAt: a.createdAt, expiresAt: a.expiresAt })),
  };
}

module.exports = { create, updateDocuments, list, detail, remove, dashboard };
