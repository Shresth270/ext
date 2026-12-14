// Which company is this application for? Used only to keep company-specific
// answers ("Why do you want to join X?") to that company.
const ATS_HOSTS = /(myworkdayjobs|workday|greenhouse|lever|ashbyhq|smartrecruiters|workable|icims|taleo|successfactors|sapsf|oraclecloud|jobvite|bamboohr|recruitee|teamtailor|zohorecruit|freshteam|darwinbox|keka|naukri|linkedin|indeed|wellfound|instahyre|internshala|unstop|superset)/i;
const GENERIC_NAMES = /^(careers?|jobs?|apply|workday|greenhouse|lever|linkedin|indeed|home|sign in|login|job application|application)$/i;
const SKIP_LABELS = new Set(['www', 'jobs', 'job', 'careers', 'career', 'apply', 'boards', 'job-boards', 'recruiting', 'hire', 'talent', 'portal', 'portalcareer', 'app', 'm']);
const PUBLIC_SUFFIX = new Set(['com', 'in', 'co', 'org', 'net', 'io', 'ai', 'uk', 'us', 'de', 'jp', 'sg', 'au', 'ca', 'eu', 'gov', 'edu', 'ac', 'tech', 'dev', 'app']);

const titleCase = (s) => s.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim();

function fromUrl(href) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host === 'localhost') return null;
  const path = url.pathname.split('/').filter(Boolean);
  const q = url.searchParams;
  if (/myworkdayjobs\.com$/.test(host)) return titleCase(host.split('.')[0]);
  if (/(greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com|recruitee\.com|wellfound\.com)$/.test(host) && path[0] && !/^(embed|jobs?|o|apply)$/.test(path[0])) return titleCase(path[0]);
  if (/successfactors\.(com|eu)$|sapsf\./.test(host) && q.get('company')) return titleCase(q.get('company').replace(/(P\d*|T\d*)$/, ''));
  if (/\.icims\.com$/.test(host)) return titleCase(host.split('.')[0].replace(/^(careers?|jobs?)-/, ''));
  if (ATS_HOSTS.test(host)) return null;
  const labels = host.split('.').filter((l) => !SKIP_LABELS.has(l));
  while (labels.length > 1 && PUBLIC_SUFFIX.has(labels[labels.length - 1])) labels.pop();
  const name = labels[labels.length - 1];
  return name ? titleCase(name) : null;
}

function companyFromPage(doc, href, adapter) {
  if (adapter && adapter.key === 'indigo') return 'IndiGo';
  const meta = doc.querySelector('meta[property="og:site_name"],meta[name="application-name"]');
  const site = meta && (meta.getAttribute('content') || '').trim();
  if (site && site.length <= 40 && !GENERIC_NAMES.test(site) && !ATS_HOSTS.test(site)) return site;
  return fromUrl(href);
}

module.exports = { companyFromPage, fromUrl };
