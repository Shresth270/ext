// All API routes in one place, so the route -> controller map is easy to
// read. Every route except register/login, the Gmail callback, the SSE
// stream (ticket-authenticated) and /meta requires a JWT.
const express = require('express');
const { z } = require('zod');
const a = require('../utils/asyncHandler');
const { requireAuth } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { rateLimit } = require('../middleware/rateLimit');
const { upload } = require('../middleware/upload');
const { idParam, objectId } = require('../validators/common');
const authV = require('../validators/auth');
const { profileUpdateBody } = require('../validators/profile');
const appV = require('../validators/application');
const miscV = require('../validators/misc');

const auth = require('../controllers/authController');
const profile = require('../controllers/profileController');
const documents = require('../controllers/documentController');
const applications = require('../controllers/applicationController');
const humanActions = require('../controllers/humanActionController');
const stream = require('../controllers/streamController');
const email = require('../controllers/emailController');
const resume = require('../controllers/resumeController');
const jobs = require('../controllers/jobController');
const notifications = require('../controllers/notificationController');
const meta = require('../controllers/metaController');
const autopilot = require('../controllers/autopilotController');

const router = express.Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 30, keyPrefix: 'auth' });
const automationLimiter = rateLimit({ windowMs: 60 * 1000, max: 20, keyPrefix: 'automation' });
const fieldParams = z.object({ id: objectId, fieldId: objectId });

router.get('/health', (_req, res) => res.json({ ok: true }));
router.get('/meta', meta.meta);

// --- auth
router.post('/auth/register', authLimiter, validate({ body: authV.registerBody }), a(auth.register));
router.post('/auth/login', authLimiter, validate({ body: authV.loginBody }), a(auth.login));
router.get('/auth/me', requireAuth, a(auth.me));
router.post('/auth/logout-all', requireAuth, a(auth.logoutEverywhere));
router.patch('/auth/settings', requireAuth, validate({ body: authV.settingsBody }), a(auth.updateSettings));

// --- live updates
router.post('/stream/ticket', requireAuth, a(stream.ticket));
router.get('/stream', stream.stream);

// --- profile
router.get('/profile', requireAuth, a(profile.getProfile));
router.put('/profile', requireAuth, validate({ body: profileUpdateBody }), a(profile.updateProfile));

// --- documents
router.get('/documents', requireAuth, validate({ query: z.object({ category: z.enum(['RESUME', 'COVER_LETTER', 'ADDITIONAL']).optional() }) }), a(documents.list));
router.post('/documents', requireAuth, upload.single('file'), validate({ body: miscV.uploadDocumentBody }), a(documents.upload));
router.patch('/documents/:id', requireAuth, validate({ params: idParam, body: miscV.updateDocumentBody }), a(documents.update));
router.delete('/documents/:id', requireAuth, validate({ params: idParam }), a(documents.remove));
router.get('/documents/:id/download', requireAuth, validate({ params: idParam }), a(documents.download));

// --- resume tools
router.get('/resume/analyses', requireAuth, a(resume.list));
router.post('/resume/analyze', requireAuth, validate({ body: miscV.analyzeResumeBody }), a(resume.analyze));
router.post('/resume/optimize', requireAuth, validate({ body: miscV.optimizeResumeBody }), a(resume.optimize));

// --- job opportunities
router.get('/jobs', requireAuth, a(jobs.list));
router.post('/jobs', requireAuth, validate({ body: miscV.jobBody }), a(jobs.create));
router.patch('/jobs/:id', requireAuth, validate({ params: idParam, body: miscV.jobBody.partial() }), a(jobs.update));
router.delete('/jobs/:id', requireAuth, validate({ params: idParam }), a(jobs.remove));
router.post('/jobs/:id/apply', requireAuth, validate({ params: idParam, body: z.object({ resumeId: objectId.optional() }) }), a(jobs.apply));

// --- applications
router.get('/dashboard', requireAuth, a(applications.dashboard));
router.get('/applications', requireAuth, validate({ query: appV.listQuery }), a(applications.list));
router.post('/applications', requireAuth, validate({ body: appV.createApplicationBody }), a(applications.create));
router.get('/applications/:id', requireAuth, validate({ params: idParam }), a(applications.detail));
router.delete('/applications/:id', requireAuth, validate({ params: idParam }), a(applications.remove));
router.patch('/applications/:id/documents', requireAuth, validate({ params: idParam, body: appV.updateDocumentsBody }), a(applications.updateDocuments));
router.post('/applications/:id/start', requireAuth, automationLimiter, validate({ params: idParam }), a(applications.start));
router.post('/applications/:id/cancel', requireAuth, validate({ params: idParam }), a(applications.cancel));
router.post('/applications/:id/retry', requireAuth, automationLimiter, validate({ params: idParam }), a(applications.retry));
router.post('/applications/:id/recheck', requireAuth, validate({ params: idParam }), a(applications.recheck));
router.post('/applications/:id/focus-browser', requireAuth, validate({ params: idParam }), a(applications.focusBrowser));
router.post('/applications/:id/handoff-ticket', requireAuth, validate({ params: idParam }), a(applications.handoffTicket));
router.post('/applications/:id/password-suggestion', requireAuth, validate({ params: idParam }), a(applications.suggestPassword));
router.post('/applications/:id/verification-link', requireAuth, validate({ params: idParam }), a(applications.openVerificationLink));
router.post('/applications/:id/relatives', requireAuth, validate({ params: idParam, body: appV.relativesBody }), a(applications.setRelatives));
router.post('/applications/:id/confirm-sensitive', requireAuth, validate({ params: idParam }), a(applications.confirmAllSensitive));
router.post('/applications/:id/email-check', requireAuth, validate({ params: idParam }), a(email.checkNow));
router.patch('/applications/:id/fields/:fieldId', requireAuth, validate({ params: fieldParams, body: appV.fieldValueBody }), a(applications.setFieldValue));
router.post('/applications/:id/fields/:fieldId/confirm', requireAuth, validate({ params: fieldParams, body: appV.fieldConfirmBody }), a(applications.confirmField));
router.post('/applications/:id/fields/:fieldId/focus', requireAuth, validate({ params: fieldParams }), a(applications.focusField));
router.post('/applications/:id/fields/:fieldId/options', requireAuth, validate({ params: fieldParams }), a(applications.loadFieldOptions));
router.post('/applications/:id/fields/:fieldId/skip', requireAuth, validate({ params: fieldParams, body: appV.fieldSkipBody }), a(applications.skipField));

// --- human actions
router.get('/human-actions', requireAuth, a(humanActions.listPending));
router.post('/human-actions/:id/respond', requireAuth, validate({ params: idParam, body: appV.humanActionResponseBody }), a(humanActions.respond));

// --- Gmail
router.get('/email/status', requireAuth, a(email.getStatus));
router.post('/email/connect', requireAuth, a(email.connect));
router.get('/email/oauth/callback', a(email.callback));
router.delete('/email/connection', requireAuth, a(email.disconnect));

// --- autopilot, bot memory, portal accounts
router.get('/autopilot', requireAuth, a(autopilot.getSettings));
router.put('/autopilot', requireAuth, validate({ body: miscV.autopilotBody }), a(autopilot.updateSettings));
router.get('/memory', requireAuth, a(autopilot.listMemory));
router.patch('/memory/:id', requireAuth, validate({ params: idParam, body: miscV.memoryUpdateBody }), a(autopilot.updateMemory));
router.delete('/memory/:id', requireAuth, validate({ params: idParam }), a(autopilot.deleteMemory));
router.get('/portal-accounts', requireAuth, a(autopilot.listPortalAccounts));
router.post('/portal-accounts/:id/reveal', requireAuth, authLimiter, validate({ params: idParam }), a(autopilot.revealPortalPassword));

// --- notifications
router.get('/notifications', requireAuth, a(notifications.list));
router.post('/notifications/read', requireAuth, validate({ body: miscV.markReadBody }), a(notifications.markRead));

module.exports = router;
