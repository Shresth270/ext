// Job links that only work inside the browser session they were copied from.
//
// SAP SuccessFactors career sites (IndiGo's included) put a per-session token
// in the address bar after you click around: career?_s.crb=…  Opened in any
// other browser — like the bot's — that address gives "The requested
// operation is not available". The token is removed from links; a link that
// has nothing else identifying the job cannot be used at all, and the user is
// told which link to copy instead.
const SF_HOST = /(^|\.)(successfactors\.(com|eu)|sapsf\.(com|eu|cn)|hr\.cloud\.sap)$/i;
const SESSION_PARAMS = ['_s.crb', '_s.sid', 'jsessionid'];
const JOB_PARAMS = ['career_job_req_id', 'jobid', 'job_req_id', 'jobreqid'];

function isSuccessFactors(host) {
  return SF_HOST.test(String(host || ''));
}

/**
 * @returns {{ url: URL, removed: string[], sessionOnly: boolean }}
 */
function cleanJobUrl(input) {
  const url = new URL(String(input).trim());
  const removed = [];
  // ;jsessionid=… in the path
  if (/;jsessionid=[^/?#]*/i.test(url.pathname)) {
    url.pathname = url.pathname.replace(/;jsessionid=[^/?#]*/gi, '');
    removed.push('jsessionid');
  }
  for (const key of [...url.searchParams.keys()]) {
    if (SESSION_PARAMS.includes(key.toLowerCase())) {
      url.searchParams.delete(key);
      removed.push(key);
    }
  }
  const hasJob = [...url.searchParams.keys()].some((k) => JOB_PARAMS.includes(k.toLowerCase())) || /\/job\//i.test(url.pathname);
  const sessionOnly = isSuccessFactors(url.hostname) && removed.length > 0 && !hasJob;
  return { url, removed, sessionOnly };
}

const SESSION_ONLY_MESSAGE =
  'This SuccessFactors link only works in the browser it was copied from: it has a session token (_s.crb) and no job number. ' +
  'Copy the job\'s shareable link instead — one that contains "career_job_req_id=" or "jobId=" (use the job page\'s Share / "Email this job" option, or the link in a job alert email).';

// SuccessFactors' page for an expired or foreign session token.
function sessionErrorPage(inspection) {
  const text = `${inspection?.title || ''} ${inspection?.text || ''}`;
  return /requested operation is not available/i.test(text) && (/successfactors/i.test(text) || isSuccessFactors(safeHost(inspection?.url)));
}

function safeHost(u) {
  try {
    return new URL(u).hostname;
  } catch {
    return '';
  }
}

module.exports = { cleanJobUrl, sessionErrorPage, isSuccessFactors, SESSION_ONLY_MESSAGE };
