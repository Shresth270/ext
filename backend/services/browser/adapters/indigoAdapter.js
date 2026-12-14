// IndiGo / InterGlobe Group career portal adapter.
//
// Built from the reference screenshots of the account-creation and
// application forms. Only what differs from the generic adapter lives here;
// the generic engine still detects and maps every field.
const generic = require('./genericAdapter');
const { normalizeLabel } = require('../../../utils/normalize');

module.exports = {
  ...generic,
  key: 'indigo',
  name: 'IndiGo / InterGlobe Group',

  matches({ host = '', text = '' } = {}) {
    return /(^|\.)(goindigo|interglobe)\./i.test(host) || /interglobe/i.test(text);
  },

  overrideKey(field) {
    const label = normalizeLabel(field.label);
    const section = normalizeLabel(field.sectionBase || field.section || '');
    // "Woman professional restarting after a career break?" in Personal Information
    if (/woman professional/.test(label) && /career break/.test(label)) return { key: 'careerBreakRestart' };
    // Statement of agreement: name as per Aadhaar is part of the declaration
    if (/statement of agreement|acknowledg/.test(section) && /aadhaar/.test(label)) return { key: 'aadhaarName' };
    // "Disability Status" in Personal Information is the yes/no question
    if (/^disability status$/.test(label)) return { key: 'disabilityStatus' };
    // The "Additional Questionnaire" contents are not known in advance: let
    // the dictionary try, and anything unrecognised stays blank for the user.
    return null;
  },

  // From the reference form: "Remove the work experience section if you do
  // not have relevant work experience information."
  workSectionRemovalInstruction: /remove (this |the )?(work experience )?section/i,
  // From the screenshots: the date pickers use DD/MM/YYYY placeholders, so
  // this is only a fallback when a placeholder is missing.
  dateFormat: 'dd/MM/yyyy',
};
