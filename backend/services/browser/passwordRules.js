// Reads the password requirements that a registration page displays, checks
// a candidate password against them, and can generate a compliant password
// for the user to look at and approve. Nothing here ever logs a password.
const crypto = require('crypto');

const DEFAULT_RULES = Object.freeze({
  minLength: 8,
  maxLength: 64,
  requireUpper: false,
  requireLower: false,
  requireDigit: false,
  requireSpecial: false,
  requireDigitOrSpecial: false,
  noSpaces: false,
  asciiOnly: false,
  source: 'default',
});

/**
 * Parse rules from the text around the password field plus the input's own
 * minlength / maxlength attributes. Returns the rules and the exact phrases
 * they were read from, so the UI can show them to the user.
 */
function parsePasswordRules(text, attrs = {}) {
  const rules = { ...DEFAULT_RULES, source: 'page', evidence: [] };
  const t = String(text || '').replace(/\s+/g, ' ');
  const note = (m) => m && rules.evidence.push(m[0].trim().slice(0, 120));

  let m;
  if ((m = t.match(/between\s+(\d{1,2})\s+(?:and|to|-)\s+(\d{1,3})\s+characters/i))) {
    rules.minLength = Number(m[1]);
    rules.maxLength = Number(m[2]);
    note(m);
  }
  if ((m = t.match(/(?:minimum|at least|min\.?)\s*(?:of\s*)?(\d{1,2})\s*(?:characters|chars)/i)) || (m = t.match(/(\d{1,2})\s*(?:characters|chars)\s*(?:minimum|or more)/i))) {
    rules.minLength = Number(m[1]);
    note(m);
  }
  if ((m = t.match(/(?:maximum|at most|max\.?|no more than|up to|not (?:be )?longer than|no longer than)\s*(?:of\s*)?(\d{1,3})\s*(?:characters|chars)/i))) {
    rules.maxLength = Number(m[1]);
    note(m);
  }
  if ((m = t.match(/(?:one|1|an?)\s+upper\s*-?\s*case|uppercase letter|capital letter/i))) {
    rules.requireUpper = true;
    note(m);
  }
  if ((m = t.match(/(?:one|1|a)\s+lower\s*-?\s*case|lowercase letter|small letter/i))) {
    rules.requireLower = true;
    note(m);
  }
  if ((m = t.match(/(?:number|numeric|digit)\s+or\s+(?:a\s+)?(?:punctuation|special|symbol)|(?:punctuation|special character|symbol)\s+or\s+(?:a\s+)?(?:number|digit)/i))) {
    rules.requireDigitOrSpecial = true;
    note(m);
  } else {
    if ((m = t.match(/(?:one|1|a)\s+(?:number|numeric|digit)|contain(?:s)? (?:a )?(?:number|digit)/i))) {
      rules.requireDigit = true;
      note(m);
    }
    if ((m = t.match(/(?:one|1|a)\s+(?:special|punctuation|symbol)|special character/i))) {
      rules.requireSpecial = true;
      note(m);
    }
  }
  if ((m = t.match(/no\s+(?:blank\s+)?spaces?\b|must not contain (?:any )?spaces?\b|cannot contain spaces?\b|spaces are not allowed/i))) {
    rules.noSpaces = true;
    note(m);
  }
  if ((m = t.match(/no\s+unicode|non[- ]?ascii|only (?:english|ascii) characters|unicode characters are not allowed|(?:must not|cannot|not) contain[^.]{0,30}unicode/i))) {
    rules.asciiOnly = true;
    note(m);
  }
  if (attrs.minLength && attrs.minLength > rules.minLength) rules.minLength = attrs.minLength;
  if (attrs.maxLength && attrs.maxLength > 0 && attrs.maxLength < rules.maxLength) rules.maxLength = attrs.maxLength;
  if (rules.evidence.length === 0 && !attrs.minLength && !attrs.maxLength) rules.source = 'default';
  return rules;
}

function validatePassword(password, rules) {
  const r = { ...DEFAULT_RULES, ...rules };
  const failures = [];
  const p = String(password || '');
  if (p.length < r.minLength) failures.push(`At least ${r.minLength} characters`);
  if (p.length > r.maxLength) failures.push(`At most ${r.maxLength} characters`);
  if (r.requireUpper && !/[A-Z]/.test(p)) failures.push('At least one uppercase letter');
  if (r.requireLower && !/[a-z]/.test(p)) failures.push('At least one lowercase letter');
  if (r.requireDigit && !/\d/.test(p)) failures.push('At least one number');
  if (r.requireSpecial && !/[^A-Za-z0-9\s]/.test(p)) failures.push('At least one special character');
  if (r.requireDigitOrSpecial && !/[\d]|[^A-Za-z0-9\s]/.test(p)) failures.push('At least one number or punctuation character');
  if (r.noSpaces && /\s/.test(p)) failures.push('No spaces');
  if (r.asciiOnly && /[^\x20-\x7E]/.test(p)) failures.push('No Unicode characters');
  return { valid: failures.length === 0, failures };
}

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const DIGITS = '23456789';
const SPECIAL = '!@#$%^*-_+=?';

function pick(set) {
  return set[crypto.randomInt(set.length)];
}

// Generates a password meeting the rules using a CSPRNG. The caller shows it
// to the user; it is used only after the user approves it.
function generatePassword(rules) {
  const r = { ...DEFAULT_RULES, ...rules };
  const length = Math.max(r.minLength, Math.min(r.maxLength, 16));
  const chars = [pick(UPPER), pick(LOWER), pick(DIGITS), pick(SPECIAL)];
  const all = UPPER + LOWER + DIGITS + SPECIAL;
  while (chars.length < length) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  const pw = chars.slice(0, length).join('');
  return validatePassword(pw, r).valid ? pw : generatePassword(rules);
}

module.exports = { parsePasswordRules, validatePassword, generatePassword, DEFAULT_RULES };
