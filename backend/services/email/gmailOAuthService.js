// Gmail connection over OAuth 2.0 (authorization-code flow).
//
// Least privilege: only the `gmail.readonly` scope (needed to search for a
// confirmation email) plus `openid email` to know which address was
// connected. Messages are fetched as metadata + snippet, never full bodies,
// and only matching metadata is stored on the application.
//
// The refresh token is stored encrypted (AES-256-GCM, bound to the user id).
// No Gmail password ever reaches Job Maxxxing.
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const env = require('../../config/env');
const AppError = require('../../utils/AppError');
const vault = require('../security/credentialVault');
const { EmailConnection } = require('../../models');

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/gmail.readonly'];

// Test hook: lets tests replace network calls.
let fetchImpl = (...args) => fetch(...args);
function setFetch(fn) {
  fetchImpl = fn;
}

function assertConfigured() {
  if (!env.gmailConfigured) throw new AppError(503, 'GMAIL_NOT_CONFIGURED', 'Gmail tracking is not configured on this server');
}

// `state` carries the user id, signed and short-lived, so the callback
// cannot be replayed for another account (CSRF protection).
function buildAuthUrl(userId) {
  assertConfigured();
  const state = jwt.sign({ sub: String(userId), n: crypto.randomBytes(8).toString('hex') }, env.JWT_SECRET, { expiresIn: '10m', algorithm: 'HS256' });
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: env.GOOGLE_REDIRECT_URI,
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'false',
    state,
  });
  return `${AUTH_URL}?${params}`;
}

function verifyState(state) {
  try {
    return jwt.verify(state, env.JWT_SECRET, { algorithms: ['HS256'] }).sub;
  } catch {
    throw AppError.badRequest('The Gmail authorization link expired. Try connecting again.', undefined, 'GMAIL_AUTH_FAILED');
  }
}

async function tokenRequest(body) {
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new AppError(502, 'GMAIL_AUTH_FAILED', 'Google rejected the authorization');
  return data;
}

function emailFromIdToken(idToken) {
  try {
    const payload = JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString('utf8'));
    return payload.email || null;
  } catch {
    return null;
  }
}

async function handleCallback({ code, state }) {
  assertConfigured();
  const userId = verifyState(state);
  const tokens = await tokenRequest({
    code,
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    redirect_uri: env.GOOGLE_REDIRECT_URI,
    grant_type: 'authorization_code',
  });
  const granted = String(tokens.scope || '').split(' ');
  if (!granted.includes('https://www.googleapis.com/auth/gmail.readonly')) {
    throw AppError.badRequest('Gmail read access was not granted, so confirmation emails cannot be tracked', undefined, 'GMAIL_AUTH_FAILED');
  }
  if (!tokens.refresh_token) throw AppError.badRequest('Google did not return a refresh token. Remove the app from your Google account and connect again.', undefined, 'GMAIL_AUTH_FAILED');
  await EmailConnection.findOneAndUpdate(
    { user: userId },
    {
      $set: {
        provider: 'gmail',
        emailAddress: emailFromIdToken(tokens.id_token),
        scopes: granted,
        status: 'ACTIVE',
        encryptedRefreshToken: vault.encrypt(tokens.refresh_token, userId),
        connectedAt: new Date(),
        lastError: null,
      },
    },
    { upsert: true }
  );
  return userId;
}

async function getAccessToken(userId) {
  const conn = await EmailConnection.findOne({ user: userId, status: 'ACTIVE' }).select('+encryptedRefreshToken');
  if (!conn) return null;
  let refreshToken;
  try {
    refreshToken = vault.decrypt(conn.encryptedRefreshToken, String(userId));
  } catch {
    await EmailConnection.updateOne({ _id: conn._id }, { $set: { status: 'ERROR', lastError: 'Stored token could not be decrypted' } });
    return null;
  }
  try {
    const data = await tokenRequest({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, refresh_token: refreshToken, grant_type: 'refresh_token' });
    return data.access_token;
  } catch {
    await EmailConnection.updateOne({ _id: conn._id }, { $set: { status: 'REVOKED', lastError: 'Authorization expired or was revoked' } });
    return null;
  }
}

async function disconnect(userId) {
  const conn = await EmailConnection.findOne({ user: userId }).select('+encryptedRefreshToken');
  if (!conn) return;
  try {
    const token = vault.decrypt(conn.encryptedRefreshToken, String(userId));
    await fetchImpl(`${REVOKE_URL}?token=${encodeURIComponent(token)}`, { method: 'POST' });
  } catch {
    /* revoke is best effort; we still delete our copy */
  }
  await EmailConnection.deleteOne({ _id: conn._id });
}

async function getStatus(userId) {
  const conn = await EmailConnection.findOne({ user: userId }).lean();
  return {
    configured: env.gmailConfigured,
    connected: Boolean(conn && conn.status === 'ACTIVE'),
    status: conn?.status || 'NOT_CONNECTED',
    emailAddress: conn?.emailAddress || null,
    lastSyncAt: conn?.lastSyncAt || null,
    lastError: conn?.lastError || null,
  };
}

module.exports = { buildAuthUrl, handleCallback, getAccessToken, disconnect, getStatus, setFetch, SCOPES };
