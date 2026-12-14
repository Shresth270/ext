// Account-provider sign-in pages (Google, Microsoft, ...) are never typed
// into by the bot, and a provider refusing automated browsers is recognised.
require('../helpers/env');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { identityProviderFor, automatedSignInBlocked } = require('../../services/browser/identityProviders');

describe('account providers', () => {
  test('provider sign-in pages are recognised by address', () => {
    assert.equal(identityProviderFor('https://accounts.google.com/v3/signin/identifier?continue=x'), 'Google');
    assert.equal(identityProviderFor('https://login.microsoftonline.com/common/oauth2/authorize'), 'Microsoft');
    assert.equal(identityProviderFor('https://appleid.apple.com/auth/authorize'), 'Apple');
    assert.equal(identityProviderFor('https://www.linkedin.com/login'), 'LinkedIn');
    assert.equal(identityProviderFor('https://www.linkedin.com/jobs/view/123'), null, 'a LinkedIn job page is not a sign-in page');
    assert.equal(identityProviderFor('https://career5.successfactors.eu/careers?company=x'), null);
    assert.equal(identityProviderFor('https://accounts.google.com.evil.example/signin'), null);
    assert.equal(identityProviderFor('not a url'), null);
  });

  test('"this browser may not be secure" is recognised; ordinary pages are not', () => {
    assert.equal(automatedSignInBlocked({ url: 'https://accounts.google.com/v3/signin/rejected?continue=x', text: '' }), true);
    assert.equal(
      automatedSignInBlocked({ url: 'https://accounts.google.com/x', text: "Couldn't sign you in. This browser or app may not be secure. Try using a different browser." }),
      true
    );
    assert.equal(automatedSignInBlocked({ url: 'https://portal.example/sso', text: "Couldn't sign you in. This browser or app may not be secure." }), true);
    assert.equal(automatedSignInBlocked({ url: 'https://portal.example/help', text: 'For the best experience use a recent browser.' }), false);
    assert.equal(automatedSignInBlocked({ url: 'https://accounts.google.com/v3/signin/identifier', text: 'Sign in. Use your Google Account. Email or phone' }), false);
    assert.equal(automatedSignInBlocked(null), false);
  });
});
