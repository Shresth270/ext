require('../helpers/env');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { parsePasswordRules, validatePassword, generatePassword } = require('../../services/browser/passwordRules');
const { matchOption } = require('../../services/browser/optionMatcher');
const { normalizeLabel } = require('../../utils/normalize');
const { detectDateFormat, formatDate, monthsBetween } = require('../../utils/dates');

const INDIGO_RULES_TEXT =
  'Password must be at least 8 characters long. Password must not be longer than 18 characters. Password must contain at least one upper case and one lower case letter. Password must contain at least one number or punctuation character. Password must not contain space or unicode characters.';

describe('password rules (read from the live form)', () => {
  const rules = parsePasswordRules(INDIGO_RULES_TEXT);
  const cases = [
    ['Ab1def', 'At least 8 characters'],
    ['Abcdefgh1234567890X', 'At most 18 characters'],
    ['abcdefg1', 'At least one uppercase letter'],
    ['ABCDEFG1', 'At least one lowercase letter'],
    ['Abcdefgh', 'At least one number or punctuation character'],
    ['Abc defg1', 'No spaces'],
    ['Abcdéfg1', 'No Unicode characters'],
  ];
  for (const [pw, failure] of cases) test(`rejects: ${failure}`, () => assert.ok(validatePassword(pw, rules).failures.includes(failure)));
  test('accepts a compliant password; punctuation counts instead of a digit', () => {
    assert.equal(validatePassword('GoodPass#2026', rules).valid, true);
    assert.equal(validatePassword('Good-Pass', rules).valid, true);
  });
  test('generated passwords always meet the rules', () => {
    for (let i = 0; i < 50; i += 1) assert.equal(validatePassword(generatePassword(rules), rules).valid, true);
  });
  test('other portals: "between 10 and 32 characters" + special character', () => {
    const r = parsePasswordRules('Your password must be between 10 and 32 characters and include a special character.');
    assert.equal(r.minLength, 10);
    assert.equal(r.maxLength, 32);
    assert.equal(r.requireSpecial, true);
  });
  test('input attributes tighten the rules', () => {
    assert.equal(parsePasswordRules('', { minLength: 12, maxLength: 20 }).minLength, 12);
  });
});

describe('option matching', () => {
  const o = (...l) => l.map((x) => ({ label: x, value: x }));
  test('calling codes in different shapes', () => {
    assert.equal(matchOption('+91', o('India (+91)', 'United States (+1)'), 'phoneCode').option.label, 'India (+91)');
    assert.equal(matchOption('+91', o('+1', '+91'), 'phoneCode').option.label, '+91');
  });
  test('+1 shared by US and Canada is resolved by country name, not guessed', () => {
    assert.equal(matchOption('+1', o('United States (+1)', 'Canada (+1)'), 'phoneCode').option.label, 'United States (+1)');
    assert.equal(matchOption('+1', o('+1', '+1 '), 'phoneCode').option, null);
  });
  test('countries and aliases', () => {
    assert.equal(matchOption('India', o('United States', 'India'), 'country').option.label, 'India');
    assert.equal(matchOption('USA', o('United States', 'India'), 'country').option.label, 'United States');
  });
  test('yes/no including long options, never "No Selection"', () => {
    assert.equal(matchOption(true, o('Yes, I am serving notice', 'No'), 'yesno').option.label, 'Yes, I am serving notice');
    assert.equal(matchOption(false, o('Yes', 'No'), 'yesno').option.label, 'No');
  });
  test('notice period in days to option labels', () => {
    assert.equal(matchOption(60, o('Immediate', '30 Days', '60 Days'), 'notice').option.label, '60 Days');
    assert.equal(matchOption(90, o('3 Months', '1 Month'), 'notice').option.label, '3 Months');
    assert.equal(matchOption(45, o('30 Days', '60 Days'), 'notice').option, null);
  });
  test('ambiguous containment is refused', () => {
    assert.equal(matchOption('Engineer', o('Software Engineer', 'Civil Engineer'), 'generic').option, null);
  });
});

describe('normalisation and dates', () => {
  test('labels', () => {
    assert.equal(normalizeLabel('Email Address: *'), 'email address');
    assert.equal(normalizeLabel('Country/Region Code:*'), 'country code');
    assert.equal(normalizeLabel('No. Of Attempts'), 'number of attempts');
    assert.equal(normalizeLabel('MTOW (kgs)'), 'maximum take off weight kgs');
    assert.equal(normalizeLabel('Are you serving notice period (Yes/No)?'), 'are you serving notice period yes / no');
  });
  test('date formats', () => {
    assert.equal(detectDateFormat({ placeholder: 'DD/MM/YYYY' }), 'dd/MM/yyyy');
    assert.equal(detectDateFormat({ inputType: 'date' }), 'yyyy-MM-dd');
    assert.equal(detectDateFormat({ placeholder: 'Enter date' }), null);
    assert.equal(formatDate('2027-01-14', 'dd/MM/yyyy'), '14/01/2027');
    assert.equal(formatDate('2027-01-14', 'dd-MMM-yyyy'), '14-Jan-2027');
    assert.equal(monthsBetween('2021-01-04', '2026-12-12'), 71);
  });
});
