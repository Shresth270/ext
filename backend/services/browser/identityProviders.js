// Sign-in pages of account providers — your Google, Microsoft, Apple,
// LinkedIn, Facebook or GitHub account — as opposed to a careers portal's own
// account.
//
// The bot never types into these pages: the portal email + password from
// Settings belong to careers portals, and your provider password is never
// given to Job Maxxxing. You sign in yourself in the live browser.
//
// Some providers (Google in particular) refuse any sign-in from a browser that
// is being remote-controlled ("This browser or app may not be secure").
// That is a deliberate security check; it is detected and reported, never
// worked around.
const PROVIDERS = [
  { name: 'Google', host: /(^|\.)accounts\.google\.com$/ },
  { name: 'Microsoft', host: /(^|\.)(login\.microsoftonline\.com|login\.live\.com|login\.microsoft\.com)$/ },
  { name: 'Apple', host: /(^|\.)appleid\.apple\.com$/ },
  { name: 'LinkedIn', host: /(^|\.)linkedin\.com$/, path: /^\/(login|uas\/login|checkpoint|oauth)/ },
  { name: 'Facebook', host: /(^|\.)facebook\.com$/, path: /^\/(login|dialog\/oauth|v\d+\.\d+\/dialog\/oauth)/ },
  { name: 'GitHub', host: /(^|\.)github\.com$/, path: /^\/(login|session)/ },
];

const BLOCKED_TEXT = /this browser or app may not be secure|couldn.t sign you in[\s\S]{0,300}(browser|app)|browser (is )?not supported[\s\S]{0,60}sign.?in|sign.?in[\s\S]{0,60}browser (is )?not supported/i;

function identityProviderFor(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const p = PROVIDERS.find((x) => x.host.test(u.hostname) && (!x.path || x.path.test(u.pathname)));
  return p ? p.name : null;
}

// The provider refused to sign in inside an automated browser.
function automatedSignInBlocked(inspection) {
  if (!inspection) return false;
  const url = inspection.url || '';
  if (/accounts\.google\.com\/.*signin\/rejected/i.test(url)) return true;
  return BLOCKED_TEXT.test(inspection.text || '') && (Boolean(identityProviderFor(url)) || /sign.?in|sign (you|me) in|log.?in/i.test(inspection.text || ''));
}

module.exports = { identityProviderFor, automatedSignInBlocked };
