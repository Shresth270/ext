// Protects against SSRF: users give us a URL and our server opens it in a
// browser, so without checks someone could point the browser at internal
// services (http://169.254.169.254, http://localhost:27017, ...).
//
// Rules: only http(s); https required unless ALLOW_INSECURE_PORTALS; the host
// must not resolve to a private, loopback or link-local address unless
// ALLOW_PRIVATE_NETWORK_PORTALS (used for the local mock portal in development).
const dns = require('dns').promises;
const net = require('net');
const env = require('../config/env');
const AppError = require('./AppError');

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  return v6 === '::1' || v6 === '::' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80') || v6.startsWith('::ffff:127.') || v6.startsWith('::ffff:10.') || v6.startsWith('::ffff:192.168.');
}

function parsePortalUrl(raw) {
  let url;
  try {
    url = new URL(String(raw).trim());
  } catch {
    throw AppError.badRequest('Enter a full link starting with https://', undefined, 'INVALID_URL');
  }
  if (!['https:', 'http:'].includes(url.protocol)) {
    throw AppError.badRequest('Only http(s) links can be automated', undefined, 'INVALID_URL');
  }
  if (url.protocol === 'http:' && !env.ALLOW_INSECURE_PORTALS) {
    throw AppError.badRequest('Use the https:// version of the link', undefined, 'INVALID_URL');
  }
  if (url.username || url.password) {
    throw AppError.badRequest('Links with embedded credentials are not allowed', undefined, 'INVALID_URL');
  }
  return url;
}

const lookupCache = new Map();

async function hostIsPrivate(hostname) {
  if (net.isIP(hostname)) return isPrivateIp(hostname);
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.internal') || hostname.endsWith('.local')) return true;
  const cached = lookupCache.get(hostname);
  if (cached && cached.expires > Date.now()) return cached.isPrivate;
  let addrs = [];
  try {
    addrs = await dns.lookup(hostname, { all: true });
  } catch {
    return false; // unresolvable: the browser will fail to load it anyway
  }
  const result = addrs.some((a) => isPrivateIp(a.address));
  lookupCache.set(hostname, { isPrivate: result, expires: Date.now() + 5 * 60 * 1000 });
  return result;
}

async function assertSafePortalUrl(raw) {
  const url = parsePortalUrl(raw);
  if (!env.ALLOW_PRIVATE_NETWORK_PORTALS && (await hostIsPrivate(url.hostname))) {
    throw AppError.badRequest('This address points to a private network and cannot be automated', undefined, 'URL_NOT_ALLOWED');
  }
  return url;
}

// For logs and the BrowserSession record: drop query string and fragment,
// which can contain tokens.
function safeUrlForStorage(raw) {
  try {
    const u = new URL(raw);
    return `${u.origin}${u.pathname}`.slice(0, 500);
  } catch {
    return null;
  }
}

module.exports = { assertSafePortalUrl, parsePortalUrl, hostIsPrivate, isPrivateIp, safeUrlForStorage };
