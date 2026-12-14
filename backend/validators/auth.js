const { z } = require('zod');

const password = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(128)
  .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), 'Use letters and at least one number');

const registerBody = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(254),
  password,
});

const loginBody = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(128),
});

const settingsBody = z.object({
  emailVerificationAssist: z.boolean().optional(),
  notifyOnHumanAction: z.boolean().optional(),
  keepBrowserOpenAfterSubmit: z.boolean().optional(),
});

module.exports = { registerBody, loginBody, settingsBody };
