// Text normalisation shared by the field mapper and the option matcher.
// Labels on real portals are messy: "First Name *", "E-mail Address:",
// "Mobile No.", "DOB (dd/mm/yyyy)". We reduce them to a predictable form
// before comparing them against the field dictionary.

const ABBREVIATIONS = [
  [/\be-?mail\b/g, 'email'],
  [/\bmob(ile)?\b/g, 'mobile'],
  [/\bph\b/g, 'phone'],
  [/\b(phone|mobile|certificate|contact|roll|registration|passport|id|udid|telephone|tel|aadhaar|account)\s+no\b\.?/g, '$1 number'],
  [/\bno\.(?=\s|$)/g, 'number'],
  [/\bnum\b/g, 'number'],
  [/\b(dob|d\.o\.b)\b/g, 'date of birth'],
  [/\byrs?\b/g, 'years'],
  [/\bhrs?\b/g, 'hours'],
  [/\bmths?\b/g, 'months'],
  [/\bzip\b/g, 'postal code'],
  [/\bpin ?code\b/g, 'postal code'],
  [/\bpincode\b/g, 'postal code'],
  [/\bpost ?code\b/g, 'postal code'],
  [/\bcountry\/region\b/g, 'country'],
  [/\bstate\/province\b/g, 'state'],
  [/\borg(anisation|anization)?\b/g, 'company'],
  [/\bfto\b/g, 'flight training organisation'],
  [/\bmtow\b/g, 'maximum take off weight'],
  [/\bctc\b/g, 'ctc'],
  [/\binr\b/g, ''],
];

function collapse(s) {
  return s.replace(/\s+/g, ' ').trim();
}

// "First Name *" -> "first name"; "Fixed Annual Pay (in INR)" -> "fixed annual pay"
function normalizeLabel(text) {
  if (!text) return '';
  let s = String(text).toLowerCase();
  s = s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
  s = s.replace(/\(\s*(required|mandatory|optional|in inr|inr|in months|in years|kgs?|hrs?)\s*\)/g, ' $1 ');
  s = s.replace(/\*/g, ' ');
  s = s.replace(/\b(required|mandatory)\b/g, ' ');
  for (const [re, rep] of ABBREVIATIONS) s = s.replace(re, rep);
  s = s.replace(/[^a-z0-9+?/ ]+/g, ' ');
  s = s.replace(/\//g, ' / ');
  s = s.replace(/[:?]+\s*$/g, '');
  return collapse(s);
}

// For dropdown / radio options: "India (+91)" -> "india +91"
function normalizeOption(text) {
  if (text === null || text === undefined) return '';
  return collapse(
    String(text)
      .toLowerCase()
      .replace(/[‘’]/g, "'")
      .replace(/[()[\],.:;_-]+/g, ' ')
  );
}

function digitsOnly(s) {
  return String(s || '').replace(/\D+/g, '');
}

function isBlank(v) {
  if (v === null || v === undefined) return true;
  if (typeof v === 'string') return v.trim() === '';
  if (Array.isArray(v)) return v.length === 0;
  return false;
}

module.exports = { normalizeLabel, normalizeOption, digitsOnly, isBlank, collapse };
