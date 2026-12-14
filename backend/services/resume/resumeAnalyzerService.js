// Resume Analyzer and Resume Optimizer.
//
// Always runs a deterministic heuristic pass (works offline, explainable in an
// interview). If an LLM is configured, it adds richer feedback on top. The
// optimizer only rewrites what is already in the resume — the prompt forbids
// inventing employers, numbers or skills.
const AppError = require('../../utils/AppError');
const { ResumeAnalysis } = require('../../models');
const { getOwnedDocument } = require('../documents/documentService');
const llm = require('../ai/llmClient');

const SECTION_PATTERNS = {
  summary: /\b(summary|profile|objective|about me)\b/i,
  experience: /\b(experience|employment|work history)\b/i,
  education: /\b(education|qualification|academic)\b/i,
  skills: /\b(skills|technologies|tech stack|competencies)\b/i,
  projects: /\b(projects?)\b/i,
  certifications: /\b(certifications?|licen[cs]es?)\b/i,
};

const ACTION_VERBS = [
  'led', 'built', 'designed', 'developed', 'implemented', 'launched', 'reduced', 'increased', 'improved', 'automated',
  'delivered', 'managed', 'migrated', 'optimised', 'optimized', 'architected', 'created', 'drove', 'owned', 'scaled',
  'negotiated', 'mentored', 'shipped', 'resolved', 'streamlined', 'analysed', 'analyzed', 'coordinated', 'established',
];

const STOP_WORDS = new Set(
  'a an and are as at be by for from has have in is it of on or that the to with will you your we our their this these those who what when where how per via etc using use able strong good excellent work working team role job candidate candidates experience years year plus including include'.split(
    ' '
  )
);

function bulletsFrom(text) {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^([-•*▪●◦]|\d+\.)\s+/.test(l) || (l.length > 40 && l.length < 300))
    .map((l) => l.replace(/^([-•*▪●◦]|\d+\.)\s+/, ''));
}

function keywordsFrom(jd) {
  const words = (jd.toLowerCase().match(/[a-z][a-z0-9+#.]{1,30}/g) || []).filter((w) => !STOP_WORDS.has(w));
  const freq = new Map();
  for (const w of words) freq.set(w, (freq.get(w) || 0) + 1);
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 40)
    .map(([w]) => w.replace(/\.$/, ''));
}

function heuristicAnalysis(text, jobDescription) {
  const findings = [];
  const sectionScores = {};
  const lower = text.toLowerCase();

  // Contact details
  const hasEmail = /[\w.+-]+@[\w-]+\.[\w.]+/.test(text);
  const hasPhone = /(\+?\d[\d\s-]{8,}\d)/.test(text);
  const hasLinkedIn = /linkedin\.com\//i.test(text);
  sectionScores.contact = (hasEmail ? 40 : 0) + (hasPhone ? 40 : 0) + (hasLinkedIn ? 20 : 0);
  if (!hasEmail) findings.push({ severity: 'critical', area: 'Contact', message: 'No email address found.' });
  if (!hasPhone) findings.push({ severity: 'warning', area: 'Contact', message: 'No phone number found.' });
  if (!hasLinkedIn) findings.push({ severity: 'info', area: 'Contact', message: 'Consider adding your LinkedIn profile URL.' });

  // Sections
  const present = Object.entries(SECTION_PATTERNS).filter(([, re]) => re.test(text)).map(([k]) => k);
  sectionScores.structure = Math.round((present.length / Object.keys(SECTION_PATTERNS).length) * 100);
  for (const s of ['experience', 'skills', 'education']) {
    if (!present.includes(s)) findings.push({ severity: 'warning', area: 'Structure', message: `No clear "${s}" section heading found.` });
  }

  // Bullets: action verbs and numbers
  const bullets = bulletsFrom(text);
  const withVerb = bullets.filter((b) => ACTION_VERBS.includes(b.split(/\s+/)[0].toLowerCase()));
  const withNumber = bullets.filter((b) => /\d/.test(b));
  sectionScores.impact = bullets.length ? Math.round(((withVerb.length + withNumber.length) / (2 * bullets.length)) * 100) : 0;
  if (bullets.length && withNumber.length / bullets.length < 0.3) {
    findings.push({ severity: 'warning', area: 'Impact', message: `Only ${withNumber.length} of ${bullets.length} bullet points include a number. Quantify results where you can.` });
  }
  if (bullets.length && withVerb.length / bullets.length < 0.5) {
    findings.push({ severity: 'info', area: 'Impact', message: 'Start more bullet points with a strong action verb (built, led, reduced...).' });
  }

  // Length
  const words = text.split(/\s+/).filter(Boolean).length;
  sectionScores.length = words < 250 ? 50 : words > 1200 ? 60 : 100;
  if (words < 250) findings.push({ severity: 'warning', area: 'Length', message: `Resume is short (${words} words). Add detail on outcomes and scope.` });
  if (words > 1200) findings.push({ severity: 'info', area: 'Length', message: `Resume is long (${words} words). Experienced candidates usually fit in 2 pages.` });

  // First-person pronouns
  if (/\b(i|me|my)\b/i.test(lower.replace(/\bi\.e\./g, ''))) {
    findings.push({ severity: 'info', area: 'Style', message: 'Avoid first-person pronouns (I, me, my) in bullet points.' });
  }

  let keywords = { matched: [], missing: [] };
  if (jobDescription && jobDescription.trim().length > 30) {
    const kws = keywordsFrom(jobDescription);
    keywords = {
      matched: kws.filter((k) => lower.includes(k)),
      missing: kws.filter((k) => !lower.includes(k)).slice(0, 20),
    };
    sectionScores.keywords = kws.length ? Math.round((keywords.matched.length / kws.length) * 100) : 0;
  }

  const values = Object.values(sectionScores);
  const score = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
  return { score, sectionScores, findings, keywords, bullets };
}

async function analyzeResume(userId, { resumeId, targetTitle, jobDescription }) {
  const doc = await getOwnedDocument(userId, resumeId, { withText: true });
  if (doc.category !== 'RESUME') throw AppError.badRequest('Choose a resume, not another document type');
  if (!doc.extractedText) throw AppError.badRequest('No text could be read from this resume. Upload a text-based PDF or DOCX.');

  const h = heuristicAnalysis(doc.extractedText, jobDescription);
  let summary = null;
  const findings = [...h.findings];

  const ai = await llm.generateJson(
    'You review resumes for experienced professionals. Respond with JSON {"summary": string, "findings": [{"severity":"info|warning|critical","area": string,"message": string}]}. Be specific and concise. Do not invent facts about the candidate.',
    `Target role: ${targetTitle || 'not specified'}\n\nJob description:\n${(jobDescription || 'not provided').slice(0, 6000)}\n\nResume text:\n${doc.extractedText.slice(0, 12000)}`
  );
  if (ai) {
    summary = typeof ai.summary === 'string' ? ai.summary.slice(0, 2000) : null;
    for (const f of Array.isArray(ai.findings) ? ai.findings.slice(0, 15) : []) {
      if (f && typeof f.message === 'string') {
        findings.push({
          severity: ['info', 'warning', 'critical'].includes(f.severity) ? f.severity : 'info',
          area: String(f.area || 'AI review').slice(0, 60),
          message: f.message.slice(0, 500),
        });
      }
    }
  }

  return ResumeAnalysis.create({
    user: userId,
    resume: doc._id,
    kind: 'ANALYSIS',
    targetTitle: targetTitle || null,
    jobDescription: jobDescription || null,
    provider: ai ? llm.providerName() : 'heuristic',
    score: h.score,
    sectionScores: h.sectionScores,
    findings,
    keywords: h.keywords,
    summary,
  });
}

async function optimizeResume(userId, { resumeId, targetTitle, jobDescription }) {
  const doc = await getOwnedDocument(userId, resumeId, { withText: true });
  if (!doc.extractedText) throw AppError.badRequest('No text could be read from this resume.');
  const h = heuristicAnalysis(doc.extractedText, jobDescription);

  let suggestions = [];
  let summary = null;
  const ai = await llm.generateJson(
    'You improve resume bullet points for a specific job. Rules: rewrite ONLY bullets that exist in the resume; never add employers, dates, metrics, tools or achievements that are not already stated; if a number would help but is unknown, write [add number] as a placeholder. Respond with JSON {"summary": string, "suggestions": [{"original": string, "suggested": string, "reason": string}]} with at most 8 suggestions.',
    `Target role: ${targetTitle || 'not specified'}\n\nJob description:\n${jobDescription.slice(0, 6000)}\n\nResume bullets:\n${h.bullets.slice(0, 40).map((b) => `- ${b}`).join('\n')}`
  );
  if (ai && Array.isArray(ai.suggestions)) {
    summary = typeof ai.summary === 'string' ? ai.summary.slice(0, 2000) : null;
    suggestions = ai.suggestions
      .filter((s) => s && typeof s.original === 'string' && typeof s.suggested === 'string')
      .slice(0, 8)
      .map((s) => ({ original: s.original.slice(0, 600), suggested: s.suggested.slice(0, 600), reason: String(s.reason || '').slice(0, 300) }));
  } else {
    // Heuristic suggestions: point at weak bullets without rewriting facts.
    suggestions = h.bullets
      .filter((b) => !/\d/.test(b) || !ACTION_VERBS.includes(b.split(/\s+/)[0].toLowerCase()))
      .slice(0, 8)
      .map((b) => ({
        original: b,
        suggested: `${ACTION_VERBS.includes(b.split(/\s+/)[0].toLowerCase()) ? b : `[Action verb] ${b.charAt(0).toLowerCase()}${b.slice(1)}`}${/\d/.test(b) ? '' : ' — [add measurable result]'}`,
        reason: 'Lead with an action verb and show a measurable outcome.',
      }));
    summary = h.keywords.missing.length
      ? `The job description mentions ${h.keywords.missing.slice(0, 8).join(', ')} which the resume does not. Add them only where they truly reflect your experience.`
      : 'Keyword coverage looks good. Focus on quantifying outcomes.';
  }

  return ResumeAnalysis.create({
    user: userId,
    resume: doc._id,
    kind: 'OPTIMIZATION',
    targetTitle: targetTitle || null,
    jobDescription,
    provider: ai ? llm.providerName() : 'heuristic',
    score: h.score,
    sectionScores: h.sectionScores,
    findings: h.findings,
    keywords: h.keywords,
    suggestions,
    summary,
  });
}

async function listAnalyses(userId, kind) {
  const q = { user: userId };
  if (kind) q.kind = kind;
  return ResumeAnalysis.find(q).sort({ createdAt: -1 }).limit(20).populate('resume', 'label originalName');
}

module.exports = { analyzeResume, optimizeResume, listAnalyses, heuristicAnalysis };
