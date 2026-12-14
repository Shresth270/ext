const crypto = require('crypto');

// Gives every request an id that appears in logs and error responses, so a
// user-reported error can be traced without logging personal data.
module.exports = function requestId(req, res, next) {
  req.id = crypto.randomUUID();
  res.setHeader('X-Request-Id', req.id);
  next();
};
