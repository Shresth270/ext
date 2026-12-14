// Everything the extension keeps lives in chrome.storage.local on your
// computer: your profile, settings, saved resume / cover letter and the
// bot's memory. Nothing is sent anywhere.
const DEFAULT_SETTINGS = {
  fillSensitive: true, // date of birth, gender, marital status, disability, Aadhaar name, salary…
  markFilled: true, // green outline on fields the bot filled
  relatives: 'no', // "no" = answer No / NA to "relatives working here"; "ask" = leave for you
};

async function loadAll() {
  const s = await chrome.storage.local.get(['profile', 'settings', 'memory', 'docs']);
  return {
    profile: s.profile || {},
    settings: { ...DEFAULT_SETTINGS, ...(s.settings || {}) },
    memory: Array.isArray(s.memory) ? s.memory : [],
    docs: s.docs || {},
  };
}

function profileFilled(profile) {
  const p = profile || {};
  return Boolean((p.personal && (p.personal.firstName || p.personal.fullLegalName)) || (p.contact && p.contact.email));
}

module.exports = { DEFAULT_SETTINGS, loadAll, profileFilled };
