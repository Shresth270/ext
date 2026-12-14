const { z } = require('zod');
const { objectId } = require('./common');

const uploadDocumentBody = z.object({
  category: z.enum(['RESUME', 'COVER_LETTER', 'ADDITIONAL']),
  label: z.string().trim().min(1).max(120).optional(),
  makeDefault: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .optional()
    .transform((v) => v === true || v === 'true'),
});

const updateDocumentBody = z.object({
  label: z.string().trim().min(1).max(120).optional(),
  makeDefault: z.boolean().optional(),
});

const analyzeResumeBody = z.object({
  resumeId: objectId,
  targetTitle: z.string().trim().max(200).optional(),
  jobDescription: z.string().max(20000).optional(),
});

const optimizeResumeBody = z.object({
  resumeId: objectId,
  targetTitle: z.string().trim().max(200).optional(),
  jobDescription: z.string().min(50, 'Paste the job description (at least 50 characters)').max(20000),
});

const jobBody = z.object({
  title: z.string().trim().min(1).max(200),
  companyName: z.string().trim().min(1).max(120),
  url: z.string().trim().url().max(2048),
  location: z.string().trim().max(120).nullable().optional(),
  workMode: z.enum(['REMOTE', 'HYBRID', 'ONSITE']).nullable().optional(),
  description: z.string().max(20000).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  status: z.enum(['SAVED', 'APPLYING', 'APPLIED', 'ARCHIVED']).optional(),
});

const markReadBody = z.object({ ids: z.array(objectId).max(200).optional() });

const autopilotBody = z.object({
  fillSensitive: z.boolean().optional(),
  authorizeSubmission: z.boolean().optional(),
  portalEmail: z.union([z.string().trim().toLowerCase().email().max(254), z.literal(''), z.null()]).optional(),
  portalPassword: z.string().min(6).max(128).optional(),
  clearPortalPassword: z.boolean().optional(),
  defaultVisibility: z.union([z.string().trim().max(200), z.null()]).optional(),
});

const memoryUpdateBody = z.object({
  value: z.union([z.string().max(5000), z.boolean(), z.null()]).optional(),
  skip: z.boolean().optional(),
});

module.exports = { uploadDocumentBody, updateDocumentBody, analyzeResumeBody, optimizeResumeBody, jobBody, markReadBody, autopilotBody, memoryUpdateBody };
