// The mapping engine is pure, so it is tested directly with field objects
// shaped like the detector's output. Labels come from the IndiGo screenshots.
require('../helpers/env');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { mapField, mapFields, pickEntry } = require('../../services/browser/fieldMapper');
const indigo = require('../../services/browser/adapters/indigoAdapter');
const generic = require('../../services/browser/adapters/genericAdapter');
const { PROFILE } = require('../helpers/fixtures');

const profile = { ...PROFILE, contact: { ...PROFILE.contact, email: 'asha.verma@example.com' } };
let n = 0;
const f = (label, controlType = 'text', extra = {}) => ({ fieldId: `f${(n += 1)}`, label, controlType, section: extra.section || 'Personal Information', sectionBase: extra.section || 'Personal Information', required: true, options: [], instance: 0, ...extra });
const opts = (...labels) => labels.map((l) => ({ label: l, value: l }));
const ctx = (extra = {}) => ({ phase: 'APPLICATION', adapter: indigo, accountEmail: 'asha.verma@example.com', sectionNotes: {}, ...extra });
const key = (field, phase = 'APPLICATION', adapter = indigo) => pickEntry(field, phase, adapter).entry?.key;

describe('label -> profile key (IndiGo forms)', () => {
  const cases = [
    ['Email Address', 'email', 'email', 'REGISTRATION'],
    ['Retype Email Address', 'emailConfirm', 'email', 'REGISTRATION'],
    ['Choose Password', 'password', 'password', 'REGISTRATION'],
    ['Retype Password', 'passwordConfirm', 'password', 'REGISTRATION'],
    ['Country/Region Code', 'phoneCountryCode', 'select', 'REGISTRATION'],
    ['Country/Region of Residence', 'country', 'select', 'REGISTRATION'],
    ['Make My Profile Visible to', 'profileVisibility', 'radio', 'REGISTRATION'],
    ['Receive new job posting notifications', 'jobAlertsOptIn', 'checkbox', 'REGISTRATION'],
    ['Hear more about career opportunities', 'careerUpdatesOptIn', 'checkbox', 'REGISTRATION'],
    ['First Name', 'firstName'],
    ['State / Province', 'state', 'select'],
    ['Primary Phone', 'phone'],
    ['Country Code', 'phoneCountryCode', 'select'],
    ['Alternate Phone', 'alternatePhone'],
    ['Date Of Birth', 'dateOfBirth', 'date-text'],
    ['Are you a woman professional looking to restart your journey after taking a career break?', 'careerBreakRestart', 'select'],
    ['Disability Status', 'disabilityStatus', 'select'],
    ['Are you serving notice period (Yes/No)?', 'servingNotice', 'select'],
    ['Serving Notice Since', 'noticeStartDate', 'date-text'],
    ['If yes, mention the last working day?', 'lastWorkingDay', 'date-text'],
    ['Experience (in months)', 'experienceMonths'],
    ['Fixed Annual Pay (in INR)', 'fixedAnnualPay'],
    ['Annual Variable Pay (in INR)', 'variablePay'],
    ['Expected CTC (in INR)', 'expectedCtc'],
    ['Any other benefit', 'otherBenefits'],
    ['Candidate Full Name as per Aadhaar', 'aadhaarName'],
    ['Resume/CV', 'resume', 'file'],
    ['Extra Curricular Acitivities / Hobbies / Interest', 'hobbiesInterests'],
    ['Extra Curricular Activities Details of Academic & Professional Experience', 'extracurricularAcademicProfessional'],
  ];
  for (const [label, expected, type = 'text', phase = 'APPLICATION'] of cases) {
    test(`"${label}" -> ${expected}`, () => assert.equal(key(f(label, type), phase), expected));
  }
  test('section decides meaning: "Company Name" in work vs relatives', () => {
    assert.equal(key(f('Company Name', 'text', { section: 'Work Experience' })), 'workCompany');
    assert.equal(key(f('Company Name (if yes)', 'text', { section: 'Relatives Working' })), 'relativeCompany');
    assert.equal(key(f('Designation', 'text', { section: 'Relatives Working' })), 'relativeDesignation');
    assert.equal(key(f('Designation', 'text', { section: 'Work Experience' })), 'workDesignation');
    assert.equal(key(f('Total(hrs)', 'text', { section: 'Aircraft wise Details of Flying experience other than A320/ATR72-600' })), 'aircraftTotalHours');
    assert.equal(key(f('No. Of Attempts', 'text', { section: 'IndiGo Cadet Pilot Program Evaluation History:' })), 'cadetAttempts');
  });
  test('"Title" is only a salutation when its options are salutations', () => {
    assert.equal(key(f('Title', 'select', { options: opts('Mr.', 'Ms.') })), 'salutation');
    assert.equal(key(f('Title', 'select', { options: opts('Engineer', 'Manager') })), undefined);
  });
});

describe('values that must not be confused', () => {
  test('fixed pay, variable pay, expected CTC and current CTC stay separate', () => {
    const [fixed, variable, expected, current] = ['Fixed Annual Pay (in INR)', 'Annual Variable Pay (in INR)', 'Expected CTC (in INR)', 'Current CTC'].map((l) => mapField(f(l), profile, ctx()));
    assert.deepEqual([fixed.fill.text, variable.fill.text, expected.fill.text, current.fill.text], ['1800000', '200000', '2600000', '2000000']);
  });
  test('total vs relevant experience', () => {
    assert.equal(mapField(f('Experience (in months)'), profile, ctx()).fill.text, '74');
    assert.equal(mapField(f('Relevant experience in months'), profile, ctx()).fill.text, '60');
  });
  test('calling code is not country of residence', () => {
    const code = mapField(f('Country Code', 'select', { options: opts('+1', '+44', '+91') }), profile, ctx());
    const country = mapField(f('Country/Region', 'select', { options: opts('India', 'United States') }), profile, ctx());
    assert.equal(code.fill.option.label, '+91');
    assert.equal(country.fill.option.label, 'India');
  });
  test('legal name is never derived from first + last name', () => {
    const m = mapField(f('Full Legal Name'), { ...profile, personal: { ...profile.personal, fullLegalName: null } }, ctx());
    assert.equal(m.status, 'NEEDS_USER_INPUT');
    assert.equal(m.fill, null);
  });
  test('Aadhaar name is used only when the user confirmed it', () => {
    const unconfirmed = { ...profile, personal: { ...profile.personal, aadhaarNameConfirmed: false } };
    assert.equal(mapField(f('Candidate Full Name as per Aadhaar'), unconfirmed, ctx()).status, 'NEEDS_USER_INPUT');
    const confirmed = mapField(f('Candidate Full Name as per Aadhaar'), profile, ctx());
    assert.equal(confirmed.status, 'NEEDS_USER_CONFIRMATION');
    assert.equal(confirmed.proposedValue, 'Asha Verma');
  });
});

describe('blank-field rules', () => {
  test('unknown required field: blank, needs input; unknown optional: optional-not-filled', () => {
    const req = mapField(f('Why do you want to join us?', 'textarea'), profile, ctx());
    assert.equal(req.status, 'NEEDS_USER_INPUT');
    assert.equal(req.fill, null);
    assert.equal(mapField(f('Favourite colour', 'text', { required: false }), profile, ctx()).status, 'OPTIONAL_NOT_FILLED');
    assert.match(mapField(f('Shoe size', 'text', { required: null }), profile, ctx()).reason, /does not say/);
  });
  test('missing profile values are left blank with a reason', () => {
    const m = mapField(f('Current Designation'), { ...profile, professional: { ...profile.professional, currentDesignation: null } }, ctx());
    assert.equal(m.status, 'NEEDS_USER_INPUT');
    assert.match(m.reason, /missing from your profile/);
  });
  test('relocation preference not confirmed -> ask the user', () => {
    const m = mapField(f('Willing to Relocate', 'select', { options: opts('Yes', 'No') }), { ...profile, preferences: { willingToRelocate: null } }, ctx());
    assert.equal(m.status, 'NEEDS_USER_INPUT');
  });
  test('a dropdown with no matching option is not guessed', () => {
    const m = mapField(f('State / Province', 'select', { options: opts('Delhi', 'Kerala') }), profile, ctx());
    assert.equal(m.status, 'NEEDS_USER_INPUT');
    assert.match(m.reason, /No option/);
  });
  test('unsupported controls are reported, not filled', () => {
    assert.equal(mapField(f('Signature pad', 'contenteditable'), profile, ctx()).status, 'UNSUPPORTED_FIELD');
  });
  test('values longer than the field allows are not truncated silently', () => {
    const m = mapField(f('Professional Achievements', 'text', { maxLength: 10 }), profile, ctx());
    assert.equal(m.status, 'AMBIGUOUS_MAPPING');
  });
});

describe('sensitive data, declarations and relatives', () => {
  test('sensitive details need confirmation', () => {
    for (const label of ['Date Of Birth', 'Gender', 'Marital Status', 'Disability Status']) {
      const type = label === 'Date Of Birth' ? 'date-text' : 'select';
      const m = mapField(f(label, type, { placeholder: 'DD/MM/YYYY', options: opts('Male', 'Female', 'Single', 'Married', 'Yes', 'No') }), profile, ctx());
      assert.equal(m.status, 'NEEDS_USER_CONFIRMATION', label);
      assert.equal(m.plan, 'CONFIRM');
    }
  });
  test('date format comes from the field; DD/MM/YYYY is used', () => {
    const m = mapField(f('Date Of Birth', 'date-text', { placeholder: 'DD/MM/YYYY' }), profile, ctx());
    assert.equal(m.fill.text, '14/03/1992');
  });
  test('with no visible format and no adapter default, the date is not guessed', () => {
    const m = mapField(f('Earliest joining date', 'text'), profile, ctx({ adapter: generic }));
    assert.equal(m.status, 'NEEDS_USER_CONFIRMATION');
    assert.match(m.reason, /date format/);
  });
  test('typed signature / terms are never automatic', () => {
    const sig = mapField(f('Typed Signature', 'checkbox', { section: 'ACKNOWLEDGEMENT' }), profile, ctx());
    assert.equal(sig.status, 'NEEDS_USER_CONFIRMATION');
    assert.equal(sig.isDeclaration, true);
    assert.notEqual(sig.plan, 'FILL');
    const terms = mapField(f('I have read and accept the Terms of Use', 'checkbox'), profile, ctx({ phase: 'REGISTRATION' }));
    assert.notEqual(terms.plan, 'FILL');
  });
  test('marketing opt-ins are a user decision', () => {
    const m = mapField(f('Hear more about career opportunities', 'checkbox', { required: false }), profile, ctx({ phase: 'REGISTRATION' }));
    assert.equal(m.plan, 'DECIDE');
  });
  test('relatives: no NA before the user answers; NA after an explicit "No" where the form asks for it', () => {
    const section = 'Relatives Working';
    const notes = { [section]: ['If no information is there pertaining to relatives then please provide value "NA" everywhere in this section'] };
    const q = f('Do you have any relative working at IndiGo/InterGlobe Group companies?', 'text', { section });
    const name = f('Name of relative', 'text', { section });
    assert.equal(mapField(q, profile, ctx({ sectionNotes: notes })).status, 'NEEDS_USER_CONFIRMATION');
    assert.equal(mapField(name, profile, ctx({ sectionNotes: notes })).fill, null);
    const no = { hasRelative: false };
    assert.equal(mapField(q, profile, ctx({ sectionNotes: notes, relativesDecision: no })).fill.text, 'NA');
    assert.equal(mapField(name, profile, ctx({ sectionNotes: notes, relativesDecision: no })).fill.text, 'NA');
    // Without the portal's NA instruction, nothing is written; a required
    // field is flagged for the user instead of getting an invented value.
    const noInstruction = mapField(name, profile, ctx({ relativesDecision: no }));
    assert.equal(noInstruction.fill, null);
    assert.equal(noInstruction.status, 'NEEDS_USER_INPUT');
    // "Yes" uses the real details, never invented ones.
    const yes = { hasRelative: true, relatives: [{ companyName: 'InterGlobe', name: 'R. Kumar', relationship: 'Sibling', designation: 'Engineer' }] };
    assert.equal(mapField(name, profile, ctx({ sectionNotes: notes, relativesDecision: yes })).fill.text, 'R. Kumar');
  });
  test('disability certificate fields are not filled when no disability is declared', () => {
    const m = mapField(f('Certificate Number or UDID Number', 'text', { section: 'Persons with disabilities status', required: false }), profile, ctx());
    assert.equal(m.status, 'OPTIONAL_NOT_FILLED');
  });
  test('email different from the verified account email needs confirmation', () => {
    const m = mapField(f('Email', 'email'), { ...profile, contact: { ...profile.contact, email: 'other@example.com' } }, ctx());
    assert.equal(m.status, 'NEEDS_USER_CONFIRMATION');
  });
});

describe('repeatable sections', () => {
  test('employment records map by instance, most recent first', () => {
    const fields = [0, 1, 2].map((i) => f('Company Name', 'text', { section: 'Work Experience', instance: i, fieldId: `w${i}` }));
    const r = mapFields(fields, profile, ctx());
    assert.equal(r[0].mapping.fill.text, 'Example Tech Pvt Ltd');
    assert.equal(r[1].mapping.fill.text, 'Sample Systems Ltd');
    assert.equal(r[2].mapping.status, 'NEEDS_USER_INPUT', 'no fake third employer');
  });
  test('"Currently Working" select gets Yes/No; end date skipped for the current job', () => {
    const cur = mapField(f('Currently Working', 'select', { section: 'Work Experience', options: opts('Yes', 'No') }), profile, ctx());
    assert.equal(cur.fill.option.label, 'Yes');
    const end = mapField(f('End Date', 'date-text', { section: 'Work Experience', placeholder: 'DD/MM/YYYY', required: false }), profile, ctx());
    assert.equal(end.status, 'OPTIONAL_NOT_FILLED');
  });
  test('aviation fields stay empty for ordinary applicants', () => {
    const m = mapField(f('Aircraft Name', 'text', { section: 'Aircraft wise Details of Flying experience', required: false }), profile, ctx());
    assert.equal(m.status, 'OPTIONAL_NOT_FILLED');
  });
});
