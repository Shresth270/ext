// Works out where we are on a career portal before doing anything:
// already signed in? on a sign-in page? on a registration page? already on
// the application form? Several signals are combined and the evidence is
// returned so the decision can be explained in the UI.
const { normalizeLabel } = require('../../utils/normalize');

const LOGGED_IN_BUTTON = /^(sign out|log ?out|logout|my (profile|applications|account|dashboard))$/i;
const USERNAME_LABEL = /^(email|email address|user ?name|username|login( id)?|user id|email id)$/;

function classifyPage(inspection, adapter) {
  const evidence = [];
  const buttons = inspection.buttons || [];
  const fields = inspection.fields || [];
  const text = inspection.text || '';
  const pw = inspection.passwordCount || 0;

  const loggedIn = buttons.some((b) => LOGGED_IN_BUTTON.test(b.text));
  if (loggedIn) evidence.push('Sign-out / my-account link visible');

  const accountExists = adapter.accountExistsText.some((re) => re.test(text));
  if (accountExists) evidence.push('Portal says an account already exists');

  const createButton = buttons.find((b) => adapter.createAccountButton.test(b.text) && !b.isLink);
  const createLink = buttons.find((b) => adapter.createAccountLink.test(b.text));
  const signInButton = buttons.find((b) => adapter.signInButton.test(b.text) && !b.isLink) || buttons.find((b) => adapter.signInButton.test(b.text));
  const applyButton = buttons.find((b) => adapter.applyButton.test(b.text));
  const hasEmailConfirm = fields.some((f) => /^(re ?type|re ?enter|confirm|repeat|verify) (your )?email/.test(normalizeLabel(f.label)));
  const usernameField = fields.find((f) => USERNAME_LABEL.test(normalizeLabel(f.label)) || f.controlType === 'email');
  const fileInputs = fields.filter((f) => f.controlType === 'file').length;

  let state = 'UNKNOWN';
  if (pw >= 2 || (pw >= 1 && hasEmailConfirm) || (pw >= 1 && createButton && !signInButton)) {
    state = 'REGISTRATION_FORM';
    evidence.push(pw >= 2 ? 'Password + confirm-password fields' : 'Registration button with password field');
  } else if (pw === 1 && usernameField) {
    state = 'SIGN_IN_FORM';
    evidence.push('Single password field with email/username');
  } else if (pw === 0 && fields.length >= 5 && (fileInputs > 0 || fields.some((f) => /first name|resume|\bcv\b/.test(normalizeLabel(f.label))))) {
    state = 'APPLICATION_FORM';
    evidence.push(`Application-style form with ${fields.length} fields`);
  } else if (applyButton && fields.length < 5) {
    state = 'JOB_PAGE';
    evidence.push(`"${applyButton.text}" button on a job page`);
  }
  if (loggedIn && state !== 'APPLICATION_FORM') state = state === 'JOB_PAGE' ? 'JOB_PAGE' : 'LOGGED_IN';

  return { state, loggedIn, accountExists, evidence, createButton, createLink, signInButton, applyButton };
}

module.exports = { classifyPage };
