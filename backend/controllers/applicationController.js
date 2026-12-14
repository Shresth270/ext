// Route -> controller -> service map (see docs/ARCHITECTURE.md):
//   POST   /api/applications                 create   -> applicationHistoryService.create
//   POST   /api/applications/:id/start       start    -> applicationActionsService.start -> workflow.run
//   GET    /api/applications/:id             detail   -> applicationHistoryService.detail
//   PATCH  /api/applications/:id/fields/:fieldId  setFieldValue -> actions.setFieldValue -> formFiller
const history = require('../services/application/applicationHistoryService');
const actions = require('../services/application/applicationActionsService');
const { issueTicket } = require('../services/events/streamTicketService');
const { loadOwnedApplication } = require('../services/application/workflowContext');
const sessionManager = require('../services/browser/sessionManager');

async function create(req, res) {
  const application = await history.create(req.user._id, req.body);
  res.status(201).json({ application });
}

async function list(req, res) {
  res.json(await history.list(req.user._id, req.validatedQuery || {}));
}

async function detail(req, res) {
  res.json(await history.detail(req.user._id, req.params.id));
}

async function dashboard(req, res) {
  res.json(await history.dashboard(req.user._id));
}

async function start(req, res) {
  await actions.start(req.user._id, req.params.id);
  res.status(202).json({ started: true });
}

async function cancel(req, res) {
  const application = await actions.cancel(req.user._id, req.params.id);
  res.json({ application });
}

async function retry(req, res) {
  await actions.retry(req.user._id, req.params.id);
  res.status(202).json({ retrying: true });
}

async function remove(req, res) {
  await history.remove(req.user._id, req.params.id);
  res.status(204).end();
}

async function updateDocuments(req, res) {
  const application = await history.updateDocuments(req.user._id, req.params.id, req.body);
  res.json({ application });
}

async function setFieldValue(req, res) {
  const field = await actions.setFieldValue(req.user._id, req.params.id, req.params.fieldId, req.body.value);
  res.json({ field });
}

async function confirmField(req, res) {
  const field = await actions.confirmField(req.user._id, req.params.id, req.params.fieldId, req.body);
  res.json({ field });
}

async function confirmAllSensitive(req, res) {
  res.json(await actions.confirmAllSensitive(req.user._id, req.params.id));
}

async function skipField(req, res) {
  const field = await actions.skipField(req.user._id, req.params.id, req.params.fieldId);
  res.json({ field });
}

async function setRelatives(req, res) {
  const fields = await actions.setRelatives(req.user._id, req.params.id, req.body);
  res.json({ fields });
}

async function recheck(req, res) {
  res.json(await actions.recheck(req.user._id, req.params.id));
}

async function suggestPassword(req, res) {
  // Shown to the user only; never stored or logged.
  res.setHeader('Cache-Control', 'no-store');
  res.json(await actions.suggestPassword(req.user._id, req.params.id));
}

async function handoffTicket(req, res) {
  const app = await loadOwnedApplication(req.user._id, req.params.id);
  res.json(issueTicket({ userId: req.user._id, purpose: 'handoff', applicationId: app._id }));
}

async function loadFieldOptions(req, res) {
  res.json({ field: await actions.loadFieldOptions(req.user._id, req.params.id, req.params.fieldId) });
}

async function focusField(req, res) {
  res.json(await actions.focusField(req.user._id, req.params.id, req.params.fieldId));
}

async function openVerificationLink(req, res) {
  res.json(await actions.openVerificationLink(req.user._id, req.params.id));
}

// Visible Chrome: bring this application's tab to the front.
async function focusBrowser(req, res) {
  const app = await loadOwnedApplication(req.user._id, req.params.id);
  res.json({ shown: await sessionManager.bringToFront(app._id) });
}

module.exports = {
  focusBrowser,
  create,
  list,
  detail,
  dashboard,
  start,
  cancel,
  retry,
  remove,
  updateDocuments,
  setFieldValue,
  confirmField,
  confirmAllSensitive,
  skipField,
  setRelatives,
  recheck,
  suggestPassword,
  handoffTicket,
  openVerificationLink,
  focusField,
  loadFieldOptions,
};
