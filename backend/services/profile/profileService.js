const { ProfessionalProfile } = require('../../models');

async function getProfile(userId) {
  let profile = await ProfessionalProfile.findOne({ user: userId });
  if (!profile) profile = await ProfessionalProfile.create({ user: userId });
  return profile;
}

// Replaces only the sections present in `update`. Inside an object section
// only the provided keys change; list sections (employment, languages...) are
// replaced as a whole because the UI edits them as a list.
async function updateProfile(userId, update) {
  const profile = await getProfile(userId);
  for (const [section, value] of Object.entries(update)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      profile.set(section, value);
    } else if (section === 'aviation') {
      for (const [k, v] of Object.entries(value)) if (v !== undefined) profile.set(`aviation.${k}`, v);
    } else {
      for (const [k, v] of Object.entries(value)) if (v !== undefined) profile.set(`${section}.${k}`, v);
    }
  }
  // An Aadhaar name typed by the user is only used once they confirm it again.
  if (update.personal && 'aadhaarName' in update.personal && !('aadhaarNameConfirmed' in update.personal)) {
    profile.set('personal.aadhaarNameConfirmed', false);
  }
  await profile.save();
  return profile;
}

// What the dashboard shows as "profile gaps". These are the values most
// application forms require; missing ones will show up as NEEDS_USER_INPUT.
const IMPORTANT = [
  ['personal.firstName', 'First name'],
  ['personal.lastName', 'Last name'],
  ['contact.email', 'Email'],
  ['contact.phoneCountryCode', 'Phone country code'],
  ['contact.phone', 'Phone number'],
  ['address.country', 'Country of residence'],
  ['address.state', 'State'],
  ['address.city', 'City'],
  ['address.postalCode', 'Postal code'],
  ['professional.currentCompany', 'Current company'],
  ['professional.currentDesignation', 'Current designation'],
  ['professional.totalExperienceMonths', 'Total experience'],
  ['compensation.currentFixedAnnual', 'Fixed annual pay'],
  ['compensation.expectedCtc', 'Expected CTC'],
  ['notice.servingNotice', 'Serving notice period (Yes/No)'],
  ['preferences.willingToRelocate', 'Willing to relocate'],
];

function completeness(profile) {
  const obj = typeof profile.toObject === 'function' ? profile.toObject() : profile;
  const get = (path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
  const missing = IMPORTANT.filter(([p]) => {
    const v = get(p);
    return v === null || v === undefined || v === '';
  }).map(([path, label]) => ({ path, label }));
  return {
    percent: Math.round(((IMPORTANT.length - missing.length) / IMPORTANT.length) * 100),
    missing,
    hasEmploymentHistory: (obj.employmentHistory || []).length > 0,
    hasLanguages: (obj.languages || []).length > 0,
  };
}

module.exports = { getProfile, updateProfile, completeness };
