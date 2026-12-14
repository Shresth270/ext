// Verifies the "Authorization: Bearer <jwt>" header and attaches req.user.
const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/AppError');
const { verifyToken } = require('../services/auth/authService');

const requireAuth = asyncHandler(async (req, _res, next) => {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) throw AppError.unauthorized();
  req.user = await verifyToken(token);
  next();
});

module.exports = { requireAuth };
