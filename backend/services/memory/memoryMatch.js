// Pure matching for the bot's memory: which remembered answer fits a field.
// No database and no Node APIs, so the website backend and the Chrome
// extension use the same code.
const { normalizeLabel, normalizeOption } = require('../../utils/normalize');

const STOP = new Set(
  'a an and are as at be by do does for from have has hold holding own possess how i if in is it me my of on or our please provide kindly the this to was we what when where which who why will would with you your yes no mention specify any currently'.split(' ')
);
const MATCH_THRESHOLD = 0.75; // plus at least 2 shared words, unless the label is identical

function tokensOf(label) {
  return [...new Set(normalizeLabel(label).split(/[\s/]+/).filter((t) => t.length > 1 && !STOP.has(t)))];
}

function labelKey(label) {
  return tokensOf(label).sort().join(' ') || normalizeLabel(label);
}

function companyTokens(name) {
  return normalizeOption(name)
    .split(' ')
    .filter((t) => t.length > 2 && !['ltd', 'limited', 'pvt', 'private', 'inc', 'group', 'company', 'companies', 'the'].includes(t));
}

// "Why do you want to join IndiGo?" names the company: scope the answer to it.
function scopeFor(label, companyName) {
  const toks = companyTokens(companyName || '');
  const words = normalizeLabel(label).split(/[\s/]+/);
  return toks.length && toks.some((t) => words.includes(t)) ? normalizeOption(companyName) : null;
}

function jaccard(a, b) {
  if (!a.length || !b.length) return 0;
  const A = new Set(a);
  const B = new Set(b);
  let inter = 0;
  for (const x of A) if (B.has(x)) inter += 1;
  return inter / (A.size + B.size - inter);
}

// Screening questions every site words differently. Two labels with the
// same meaning here are the same question, whatever the wording.
const SAME_QUESTION = [
  ['source', /how did you (hear|learn|find out|come to know|get to know) (about|of)|where did you (hear|find|see|learn)|(referral|application|candidate|lead) source|^source$|how did you find (us|this|the)/],
  ['work-authorization', /(legally )?(authori[sz]ed|eligible|permitted|allowed) to work|work (authori[sz]ation|permit|eligibility)|right to work/],
  ['sponsorship', /(require|need|requires|needs).{0,40}sponsor|sponsorship/],
  ['adult', /(are you )?(at least |over |above )?(18|eighteen)( years( of age| old)?| or older|\+)|age of (18|majority)/],
  ['shifts', /(willing|open|able|comfortable|ready) to work (in )?(night|rotational|rotating|evening|weekend|different) shifts?/],
  ['travel', /(willing|open|able|comfortable|ready) to travel/],
  ['backlogs', /\b(active |current |any |number of )?(backlogs?|arrears?|kts?)\b/],
  ['education-gap', /(gap|break) (year|years|in (your )?(education|studies|academics))|education(al)? gap/],
  ['pronouns', /^(your )?pronouns?$|preferred pronouns?/],
  ['hackerrank', /hacker ?rank/],
  ['leetcode', /leet ?code/],
  ['codechef', /code ?chef/],
  ['codeforces', /code ?forces/],
  ['preferred-location', /(preferred|preference|desired) (work |job )?(location|city|cities)|location preference/],
  ['expected-stipend', /(expected|desired) stipend|stipend expect/],
];

function sameQuestionKey(label) {
  const l = normalizeLabel(label);
  for (const [key, re] of SAME_QUESTION) if (re.test(l)) return key;
  return null;
}

/**
 * Best remembered answer for a field, or null.
 * @param {Array} memory LearnedAnswer objects (lean)
 * @param {object} field detected field { label, controlType }
 * @param {{ companyName, profileKey }} ctx
 */
function findMatch(memory, field, { companyName, profileKey } = {}) {
  if (!memory || !memory.length) return null;
  const key = labelKey(field.label);
  const toks = tokensOf(field.label);
  const same = sameQuestionKey(field.label);
  const company = companyName ? normalizeOption(companyName) : null;
  let best = null;
  for (const m of memory) {
    if (m.kind !== 'FIELD') continue;
    if (m.companyScope && m.companyScope !== company) continue;
    let score = 0;
    if (profileKey && m.profileKey === profileKey) score = 1;
    else if (m.labelKey === key) score = 1;
    else if (same && sameQuestionKey(m.label) === same) score = 0.95;
    else {
      const shared = toks.filter((t) => (m.tokens || []).includes(t)).length;
      score = shared >= 2 ? jaccard(toks, m.tokens || []) : 0;
    }
    // Free text cannot answer a file upload and vice versa.
    if ((m.controlType === 'file') !== (field.controlType === 'file')) score = 0;
    if (score >= MATCH_THRESHOLD && (!best || score > best.score || (score === best.score && m.companyScope && !best.m.companyScope))) best = { m, score };
  }
  return best ? { ...best.m, score: best.score } : null;
}

function findRelatives(memory, companyName) {
  const company = normalizeOption(companyName || '');
  return (memory || []).find((m) => m.kind === 'RELATIVES' && m.companyScope === company) || null;
}

module.exports = { STOP, MATCH_THRESHOLD, tokensOf, labelKey, companyTokens, scopeFor, jaccard, findMatch, findRelatives, sameQuestionKey };
