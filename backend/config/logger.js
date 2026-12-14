// Minimal structured JSON logger. Every metadata object passes through `redact`
// so passwords, OTPs, tokens and similar values never reach log output.
const env = require('./env');
const { redact, redactString } = require('../utils/redact');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = LEVELS[env.LOG_LEVEL] ?? LEVELS.info;

function write(level, message, meta) {
  if (LEVELS[level] < threshold) return;
  if (env.isTest && level !== 'error' && !process.env.TEST_VERBOSE) return;
  const line = {
    time: new Date().toISOString(),
    level,
    msg: redactString(message),
    ...(meta ? redact(meta) : {}),
  };
  const out = level === 'error' || level === 'warn' ? process.stderr : process.stdout;
  out.write(`${JSON.stringify(line)}\n`);
}

const logger = {
  debug: (msg, meta) => write('debug', msg, meta),
  info: (msg, meta) => write('info', msg, meta),
  warn: (msg, meta) => write('warn', msg, meta),
  error: (msg, meta) => write('error', msg, meta),
  child(bindings) {
    return {
      debug: (msg, meta) => write('debug', msg, { ...bindings, ...meta }),
      info: (msg, meta) => write('info', msg, { ...bindings, ...meta }),
      warn: (msg, meta) => write('warn', msg, { ...bindings, ...meta }),
      error: (msg, meta) => write('error', msg, { ...bindings, ...meta }),
    };
  },
};

module.exports = logger;
