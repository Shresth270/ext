// Removes secrets and sensitive personal values from anything before it is logged,
// emitted to the browser as an event, or stored in an error record.
// Keys are matched case-insensitively and by substring, so `newPassword`,
// `passwordConfirm`, `otpCode`, `accessToken` and `refresh_token` are all caught.

const SECRET_KEY_PARTS = [
  'password',
  'passwd',
  'secret',
  'token',
  'otp',
  'authorization',
  'cookie',
  'credential',
  'apikey',
  'api_key',
  'udid',
  'aadhaar',
  'certificatenumber',
];

const REDACTED = '[REDACTED]';

function isSecretKey(key) {
  const k = String(key).toLowerCase().replace(/[-\s]/g, '');
  return SECRET_KEY_PARTS.some((part) => k.includes(part));
}

function redact(value, depth = 0) {
  if (depth > 8) return '[Truncated]';
  if (value === null || value === undefined) return value;
  if (value instanceof Error) {
    return { name: value.name, message: redactString(value.message), code: value.code };
  }
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value instanceof Date) return value.toISOString();
  // ObjectIds, Mongoose documents, Buffers... serialise them the way JSON
  // would before inspecting keys (otherwise an ObjectId becomes {}).
  if (typeof value === 'object' && Object.getPrototypeOf(value) !== Object.prototype && typeof value.toJSON === 'function') {
    return redact(value.toJSON(), depth + 1);
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = isSecretKey(k) ? REDACTED : redact(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string') return redactString(value);
  return value;
}

// Scrubs obvious secrets that end up inside free text (e.g. an error message
// that echoes a URL with ?token=...).
function redactString(str) {
  return String(str)
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, `$1${REDACTED}`)
    .replace(/([?&](?:token|ticket|code|key|password|otp)=)[^&\s]+/gi, `$1${REDACTED}`);
}

module.exports = { redact, redactString, isSecretKey, REDACTED };
