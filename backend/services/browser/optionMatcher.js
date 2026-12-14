// Picks the dropdown / radio option that corresponds to a profile value.
// Returns { option, confidence, reason }. When nothing matches clearly it
// returns option: null — the field is then left for the user, never guessed.
const { normalizeOption, digitsOnly } = require('../../utils/normalize');

const COUNTRY_ALIASES = {
  india: ['india', 'in', 'ind', 'bharat', 'republic of india'],
  'united states': ['united states', 'united states of america', 'usa', 'us', 'u s a', 'america'],
  'united kingdom': ['united kingdom', 'uk', 'u k', 'great britain', 'britain', 'england'],
  'united arab emirates': ['united arab emirates', 'uae', 'u a e'],
  singapore: ['singapore', 'sg'],
  canada: ['canada', 'ca'],
  australia: ['australia', 'au'],
  germany: ['germany', 'de', 'deutschland'],
};

const CALLING_CODES = { '+91': 'india', '+1': 'united states', '+44': 'united kingdom', '+971': 'united arab emirates', '+65': 'singapore', '+61': 'australia', '+49': 'germany' };

const SYNONYMS = {
  yes: ['yes', 'y', 'true', 'i am', 'i do', 'currently serving'],
  no: ['no', 'n', 'false', 'i am not', 'i do not', 'none', 'not serving'],
  male: ['male', 'm', 'man'],
  female: ['female', 'f', 'woman'],
  'non-binary': ['non binary', 'nonbinary', 'non-binary'],
  'prefer not to say': ['prefer not to say', 'prefer not to disclose', 'do not wish to disclose', 'decline to self identify', 'not disclosed'],
  mr: ['mr', 'mister'],
  ms: ['ms'],
  mrs: ['mrs'],
  miss: ['miss'],
  dr: ['dr', 'doctor'],
  mx: ['mx'],
  single: ['single', 'unmarried', 'never married'],
  married: ['married'],
  divorced: ['divorced'],
  widowed: ['widowed', 'widow', 'widower'],
  separated: ['separated'],
};

function canonicalCountry(v) {
  const n = normalizeOption(v);
  for (const [canon, aliases] of Object.entries(COUNTRY_ALIASES)) if (aliases.includes(n)) return canon;
  return n;
}

function optionText(o) {
  return normalizeOption(o.label || o.value);
}

function unique(matches) {
  return matches.length === 1 ? matches[0] : null;
}

function matchCallingCode(value, options) {
  const want = digitsOnly(value);
  if (!want) return { option: null, confidence: 0, reason: 'No calling code in profile' };
  const country = CALLING_CODES[`+${want}`];
  // Options look like "+91", "91", "India (+91)", "IN +91", "India".
  const byDigits = options.filter((o) => {
    const t = `${o.label} ${o.value}`;
    const groups = t.match(/\+?\d{1,4}/g) || [];
    return groups.some((g) => digitsOnly(g) === want);
  });
  if (byDigits.length === 1) return { option: byDigits[0], confidence: 0.97, reason: 'Calling code matched' };
  if (byDigits.length > 1 && country) {
    // +1 is shared by the US and Canada etc. Use the country name to choose.
    const named = byDigits.filter((o) => canonicalCountry(o.label.replace(/\(?\+?\d+\)?/g, '')) === country || normalizeOption(o.label).includes(country));
    if (named.length === 1) return { option: named[0], confidence: 0.9, reason: 'Calling code and country matched' };
    return { option: null, confidence: 0, reason: `Several options use +${want}` };
  }
  if (country) {
    const named = options.filter((o) => canonicalCountry(o.label) === country);
    if (named.length === 1) return { option: named[0], confidence: 0.85, reason: 'Country name option for calling code' };
  }
  return { option: null, confidence: 0, reason: `No option for +${want}` };
}

function matchCountry(value, options) {
  const want = canonicalCountry(value);
  const exact = options.filter((o) => canonicalCountry(o.label) === want || canonicalCountry(o.value) === want);
  const one = unique(exact);
  if (one) return { option: one, confidence: 0.97, reason: 'Country matched' };
  return { option: null, confidence: 0, reason: `No option for "${value}"` };
}

function matchWithSynonyms(value, options) {
  const want = normalizeOption(value);
  const family = Object.entries(SYNONYMS).find(([canon, list]) => canon === want || list.includes(want));
  const accepted = family ? [family[0], ...family[1]] : [want];
  const hits = options.filter((o) => {
    const t = optionText(o);
    const first = t.split(' ')[0];
    return accepted.includes(t) || accepted.includes(normalizeOption(o.value)) || (accepted.includes(first) && t.split(' ').length <= 3);
  });
  const one = unique(hits);
  if (one) return { option: one, confidence: 0.95, reason: 'Option matched' };
  return null;
}

function matchGeneric(value, options) {
  const want = normalizeOption(value);
  if (!want) return { option: null, confidence: 0, reason: 'Empty value' };
  const exact = options.filter((o) => optionText(o) === want || normalizeOption(o.value) === want);
  if (exact.length === 1) return { option: exact[0], confidence: 0.98, reason: 'Exact option' };
  const syn = matchWithSynonyms(value, options);
  if (syn) return syn;
  // Whole-word containment, only if unique ("Bengaluru" -> "Bengaluru (Bangalore)")
  const wordRe = new RegExp(`(^| )${want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`);
  const contains = options.filter((o) => wordRe.test(optionText(o)));
  if (contains.length === 1) return { option: contains[0], confidence: 0.85, reason: 'Option contains value' };
  return { option: null, confidence: 0, reason: `No option matches "${value}"` };
}

// "30" days -> "30 Days" / "1 Month" / "Immediate"
function matchNoticePeriod(days, options) {
  const d = Number(days);
  if (!Number.isFinite(d)) return { option: null, confidence: 0, reason: 'No notice period in profile' };
  const scored = options
    .map((o) => {
      const t = optionText(o);
      if (d === 0 && /immediate|0 days|no notice/.test(t)) return { o, days: 0 };
      const m = t.match(/(\d+)\s*(day|week|month)/);
      if (!m) return null;
      const n = Number(m[1]);
      const asDays = m[2] === 'day' ? n : m[2] === 'week' ? n * 7 : n * 30;
      return { o, days: asDays };
    })
    .filter(Boolean)
    .filter((s) => s.days === d);
  if (scored.length === 1) return { option: scored[0].o, confidence: 0.95, reason: 'Notice period matched' };
  return { option: null, confidence: 0, reason: `No option for ${d} days` };
}

function matchOption(value, options, kind = 'generic') {
  if (!options || options.length === 0) return { option: null, confidence: 0, reason: 'No options available' };
  if (value === null || value === undefined || value === '') return { option: null, confidence: 0, reason: 'No value' };
  switch (kind) {
    case 'phoneCode':
      return matchCallingCode(value, options);
    case 'country':
      return matchCountry(value, options);
    case 'notice':
      return matchNoticePeriod(value, options);
    case 'yesno': {
      const v = value === true || value === 'true' ? 'yes' : value === false || value === 'false' ? 'no' : value;
      const syn = matchWithSynonyms(v, options);
      if (syn) return syn;
      // Long options like "Yes, I am currently serving notice"
      const lead = normalizeOption(v) === 'yes' ? /^yes\b/ : normalizeOption(v) === 'no' ? /^no\b/ : null;
      const hits = lead ? options.filter((o) => lead.test(optionText(o))) : [];
      if (hits.length === 1) return { option: hits[0], confidence: 0.9, reason: 'Yes/No option matched' };
      return { option: null, confidence: 0, reason: 'No Yes/No option' };
    }
    default:
      return matchGeneric(value, options);
  }
}

module.exports = { matchOption, canonicalCountry };
