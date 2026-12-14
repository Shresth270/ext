// Small fixed-window rate limiter (per IP + route group). Enough to slow
// down password guessing on /auth and spamming of automation starts. For
// several instances, move the counters to Redis.
const AppError = require('../utils/AppError');

function rateLimit({ windowMs, max, keyPrefix }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.resetAt < now) hits.delete(k);
  }, windowMs).unref();

  return (req, _res, next) => {
    const key = `${keyPrefix}:${req.user ? req.user._id : req.ip}`;
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || entry.resetAt < now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    entry.count += 1;
    if (entry.count > max) {
      return next(new AppError(429, 'RATE_LIMITED', 'Too many requests. Please wait a moment and try again.'));
    }
    return next();
  };
}

module.exports = { rateLimit };
