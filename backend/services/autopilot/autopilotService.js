// Autopilot settings: the portal account identity (email + encrypted
// password) and the user's standing authorisations.
const AppError = require('../../utils/AppError');
const vault = require('../security/credentialVault');
const { User, EmailConnection } = require('../../models');
const { normalizeOption } = require('../../utils/normalize');

async function getSettings(userId) {
  const user = await User.findById(userId).select('+portalPasswordEncrypted');
  if (!user) throw AppError.notFound('User');
  const gmail = await EmailConnection.findOne({ user: userId, status: 'ACTIVE' }).lean();
  const a = user.autopilot || {};
  return {
    fillSensitive: a.fillSensitive !== false,
    authorizeSubmission: Boolean(a.authorizeSubmission),
    authorizedAt: a.authorizedAt || null,
    portalEmail: a.portalEmail || null,
    defaultVisibility: a.defaultVisibility || null,
    portalPasswordSaved: Boolean(user.portalPasswordEncrypted),
    gmailConnected: Boolean(gmail),
    // What still needs the user, so the UI can show a setup checklist.
    handsFree: Boolean(a.portalEmail && user.portalPasswordEncrypted && a.authorizeSubmission && gmail),
  };
}

async function updateSettings(userId, body) {
  const set = {};
  if (body.fillSensitive !== undefined) set['autopilot.fillSensitive'] = body.fillSensitive;
  if (body.authorizeSubmission !== undefined) {
    set['autopilot.authorizeSubmission'] = body.authorizeSubmission;
    set['autopilot.authorizedAt'] = body.authorizeSubmission ? new Date() : null;
  }
  if (body.portalEmail !== undefined) set['autopilot.portalEmail'] = body.portalEmail || null;
  if (body.defaultVisibility !== undefined) set['autopilot.defaultVisibility'] = body.defaultVisibility || null;
  if (body.portalPassword) set.portalPasswordEncrypted = vault.encrypt(body.portalPassword, `${userId}:portal-default`);
  if (body.clearPortalPassword) set.portalPasswordEncrypted = null;
  await User.updateOne({ _id: userId }, { $set: set });
  return getSettings(userId);
}

// Plain-text default portal password, for the workflow only. Never returned by the API.
async function getPortalPassword(userId) {
  const user = await User.findById(userId).select('+portalPasswordEncrypted');
  if (!user || !user.portalPasswordEncrypted) return null;
  try {
    return vault.decrypt(user.portalPasswordEncrypted, `${userId}:portal-default`);
  } catch {
    return null;
  }
}

// The account email for career portals: the autopilot one, else the profile's, else the login email.
function loginEmailFor(user, profile) {
  return user?.autopilot?.portalEmail || profile?.contact?.email || user?.email || null;
}

// The visibility option to choose: the user's preference if offered,
// otherwise the most private one ("only recruiters managing jobs I apply to").
function pickVisibility(options, preferred) {
  if (!options || !options.length) return null;
  if (preferred) {
    const hit = options.find((o) => normalizeOption(o) === normalizeOption(preferred));
    if (hit) return hit;
  }
  return options.find((o) => /only|jobs? i apply|private|hidden|no one/i.test(o)) || options[options.length - 1];
}

module.exports = { getSettings, updateSettings, getPortalPassword, loginEmailFor, pickVisibility };
