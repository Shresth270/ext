// Signing in to a company portal.
//
// Default: the user signs in themselves through the live browser handoff;
// we never see their password. Only if they explicitly chose to save their
// portal credentials (encrypted) do we fill the sign-in form for them.
const { normalizeLabel } = require('../../utils/normalize');
const { fillField, clickButton, FillError } = require('../browser/formFiller');

const USERNAME_LABEL = /^(email|email address|user ?name|username|login( id)?|user id|email id)$/;

async function signInWithSavedCredentials(page, inspection, { loginEmail, password }, adapter) {
  const userField = inspection.fields.find((f) => USERNAME_LABEL.test(normalizeLabel(f.label)) || f.controlType === 'email');
  const pwField = inspection.fields.find((f) => f.controlType === 'password');
  const button = inspection.buttons.find((b) => adapter.signInButton.test(b.text) && !b.isLink && !b.disabled);
  if (!userField || !pwField || !button) throw new FillError('FORM_FIELD_NOT_FOUND', 'Could not find the sign-in form');
  await fillField(page, userField, { kind: 'text', text: loginEmail });
  await fillField(page, pwField, { kind: 'secret', secret: password });
  await clickButton(page, button);
}

module.exports = { signInWithSavedCredentials };
