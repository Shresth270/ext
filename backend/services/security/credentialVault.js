// Authenticated encryption (AES-256-GCM) for the few secrets we ever persist:
//  - a company-portal password, ONLY if the user explicitly opts in
//  - a Gmail OAuth refresh token
//
// GCM gives confidentiality AND integrity: if the ciphertext or tag is
// tampered with, decrypt() throws instead of returning garbage.
// The key comes from CREDENTIAL_ENCRYPTION_KEY (never from the database), so a
// database leak alone does not reveal the secrets. `v` records the key version
// so keys can be rotated later.
const crypto = require('crypto');
const env = require('../../config/env');

const KEY_VERSION = 1;
const ALGO = 'aes-256-gcm';

function getKey() {
  return Buffer.from(env.CREDENTIAL_ENCRYPTION_KEY, 'base64');
}

function encrypt(plaintext, aad) {
  if (typeof plaintext !== 'string' || plaintext.length === 0) throw new Error('Nothing to encrypt');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, getKey(), iv);
  // Additional authenticated data binds the ciphertext to its owner, so a
  // ciphertext copied onto another user's record will not decrypt.
  if (aad) cipher.setAAD(Buffer.from(String(aad)));
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    v: KEY_VERSION,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
}

function decrypt(box, aad) {
  if (!box || box.v !== KEY_VERSION) throw new Error('Unsupported ciphertext version');
  const decipher = crypto.createDecipheriv(ALGO, getKey(), Buffer.from(box.iv, 'base64'));
  if (aad) decipher.setAAD(Buffer.from(String(aad)));
  decipher.setAuthTag(Buffer.from(box.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(box.data, 'base64')), decipher.final()]).toString('utf8');
}

module.exports = { encrypt, decrypt, KEY_VERSION };
