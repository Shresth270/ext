// Loads and validates environment variables once, at startup.
// Every other file imports `env` from here instead of reading process.env directly,
// so a missing or malformed secret fails fast with a clear message.
require('dotenv').config();
const { z } = require('zod');

const bool = (def) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : ['1', 'true', 'yes'].includes(v.toLowerCase())));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/job_maxxxing'),
  CLIENT_ORIGIN: z.string().default('http://localhost:5173'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  // 32-byte key, base64 encoded. Used for AES-256-GCM encryption of opted-in
  // company credentials and Gmail refresh tokens.
  CREDENTIAL_ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'CREDENTIAL_ENCRYPTION_KEY must be 32 bytes, base64 encoded'),
  UPLOAD_DIR: z.string().default('./uploads'),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(5),
  BROWSER_HEADLESS: bool(true),
  BROWSER_EXECUTABLE_PATH: z.string().optional(),
  // tabs: one real Chrome window (per Job Maxxxing user) with a tab per
  //       application; sign-ins on portals are kept between applications.
  // isolated: a separate, throw-away browser context per application.
  // Default: tabs when Chrome is visible, isolated when headless.
  BROWSER_WINDOW_MODE: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['tabs', 'isolated']).optional()),
  BROWSER_PROFILE_DIR: z.string().optional(),
  BROWSER_NAV_TIMEOUT_MS: z.coerce.number().int().positive().default(45000),
  BROWSER_SESSION_IDLE_MINUTES: z.coerce.number().int().positive().default(30),
  MAX_CONCURRENT_SESSIONS: z.coerce.number().int().positive().default(3),
  AUTOPILOT_EMAIL_WAIT_SECONDS: z.coerce.number().int().min(5).max(900).default(120),
  AUTOPILOT_EMAIL_POLL_SECONDS: z.coerce.number().min(0.2).max(60).default(5),
  HUMAN_ACTION_TIMEOUT_MINUTES: z.coerce.number().int().positive().default(15),
  // Allow http:// application URLs (needed for the local mock portal). Keep false in production.
  ALLOW_INSECURE_PORTALS: bool(false),
  // Block automation against private/loopback addresses unless explicitly allowed (SSRF protection).
  ALLOW_PRIVATE_NETWORK_PORTALS: bool(false),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_REDIRECT_URI: z.string().optional(),
  EMAIL_POLL_INTERVAL_MINUTES: z.coerce.number().int().positive().default(10),
  CONFIRMATION_EMAIL_WINDOW_HOURS: z.coerce.number().int().positive().default(72),
  LLM_PROVIDER: z.enum(['none', 'gemini', 'openai']).default('none'),
  LLM_API_KEY: z.string().optional(),
  LLM_MODEL: z.string().optional(),
  LLM_BASE_URL: z.string().optional(),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  DISABLE_BACKGROUND_JOBS: bool(false),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const problems = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  // eslint-disable-next-line no-console
  console.error(`Invalid environment configuration:\n${problems}\nCopy backend/.env.example to backend/.env and fill it in.`);
  process.exit(1);
}

const env = Object.freeze({
  ...parsed.data,
  isProd: parsed.data.NODE_ENV === 'production',
  isTest: parsed.data.NODE_ENV === 'test',
  gmailConfigured: Boolean(parsed.data.GOOGLE_CLIENT_ID && parsed.data.GOOGLE_CLIENT_SECRET && parsed.data.GOOGLE_REDIRECT_URI),
  BROWSER_WINDOW_MODE: parsed.data.BROWSER_WINDOW_MODE || (parsed.data.BROWSER_HEADLESS ? 'isolated' : 'tabs'),
  BROWSER_PROFILE_DIR: require('path').resolve(parsed.data.BROWSER_PROFILE_DIR || require('path').join(__dirname, '..', '.chrome-profile')),
});

module.exports = env;
