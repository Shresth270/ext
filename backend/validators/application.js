const { z } = require('zod');
const { objectId } = require('./common');

const createApplicationBody = z.object({
  companyName: z.string().trim().min(1).max(120),
  jobTitle: z.string().trim().min(1).max(200),
  applicationUrl: z.string().trim().min(8).max(2048),
  adapterKey: z.enum(['auto', 'generic', 'indigo']).default('auto'),
  resumeId: objectId.nullable().optional(),
  coverLetterId: objectId.nullable().optional(),
  additionalDocumentIds: z.array(objectId).max(5).optional(),
  jobOpportunityId: objectId.nullable().optional(),
});

const updateDocumentsBody = z.object({
  resumeId: objectId.nullable().optional(),
  coverLetterId: objectId.nullable().optional(),
  additionalDocumentIds: z.array(objectId).max(5).optional(),
});

const listQuery = z.object({
  stage: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

// Responses to human actions. Secrets (password, otp) are accepted here but
// used in memory only — they are never written to the HumanAction document.
const humanActionResponseBody = z.object({
  decision: z.enum(['APPROVE', 'REJECT', 'DONE', 'RETRY', 'HAVE_ACCOUNT', 'CREATE_ACCOUNT', 'CONTINUE', 'STOP', 'SUCCEEDED', 'FAILED']),
  // APPROVE_REGISTRATION
  password: z.string().min(1).max(128).optional(),
  profileVisibility: z.string().max(200).optional(),
  jobAlertsOptIn: z.boolean().optional(),
  careerUpdatesOptIn: z.boolean().optional(),
  acceptTerms: z.boolean().optional(),
  saveCredentials: z.boolean().optional(),
  // OTP
  otp: z
    .string()
    .regex(/^[A-Za-z0-9-]{3,12}$/)
    .optional(),
  // SELECT_DOCUMENT
  resumeId: objectId.optional(),
  note: z.string().max(500).optional(),
});

const fieldValueBody = z.object({
  value: z.union([z.string().max(5000), z.boolean(), z.array(z.string().max(500)).max(50)]),
});

const fieldConfirmBody = z.object({
  // For declarations the client must echo that the user saw the text.
  acknowledged: z.literal(true),
  value: z.union([z.string().max(5000), z.boolean()]).optional(),
});

const fieldSkipBody = z.object({ acknowledged: z.literal(true) });

const relativesBody = z.object({
  hasRelative: z.boolean(),
  relatives: z
    .array(
      z.object({
        companyName: z.string().trim().min(1).max(120),
        name: z.string().trim().min(1).max(120),
        relationship: z.string().trim().min(1).max(60),
        otherRelationship: z.string().trim().max(60).optional(),
        designation: z.string().trim().min(1).max(120),
      })
    )
    .max(5)
    .optional(),
});

const generatePasswordBody = z.object({});

module.exports = {
  createApplicationBody,
  updateDocumentsBody,
  listQuery,
  humanActionResponseBody,
  fieldValueBody,
  fieldConfirmBody,
  fieldSkipBody,
  relativesBody,
  generatePasswordBody,
};
