// Job Maxxxing's own login (not company portals).
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const env = require('../../config/env');
const AppError = require('../../utils/AppError');
const { User, ProfessionalProfile } = require('../../models');

const BCRYPT_ROUNDS = env.isTest ? 4 : 12;
let dummyHash = null;

function signToken(user) {
  return jwt.sign({ sub: String(user._id), tv: user.tokenVersion }, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN,
    algorithm: 'HS256',
  });
}

async function register({ name, email, password }) {
  const existing = await User.findOne({ email: email.toLowerCase() }).lean();
  if (existing) throw AppError.conflict('An account with this email already exists', 'EMAIL_TAKEN');
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const user = await User.create({ name, email, passwordHash });
  // Start an empty profile seeded with what we already know.
  const [firstName, ...rest] = name.trim().split(/\s+/);
  await ProfessionalProfile.create({
    user: user._id,
    personal: { firstName, lastName: rest.length ? rest[rest.length - 1] : null },
    contact: { email: user.email },
  });
  return { user, token: signToken(user) };
}

async function login({ email, password }) {
  const user = await User.findOne({ email: email.toLowerCase() }).select('+passwordHash');
  // Same error for "no user" and "wrong password" so emails cannot be enumerated.
  // Comparing against a dummy hash keeps the response time the same too.
  if (!dummyHash) dummyHash = await bcrypt.hash('dummy-password-for-timing', BCRYPT_ROUNDS);
  const ok = await bcrypt.compare(password, user ? user.passwordHash : dummyHash);
  if (!user || !ok) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  return { user, token: signToken(user) };
}

async function logoutEverywhere(userId) {
  await User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
}

async function verifyToken(token) {
  let payload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    throw AppError.unauthorized('Session expired or invalid. Please sign in again.');
  }
  const user = await User.findById(payload.sub);
  if (!user || user.tokenVersion !== payload.tv) throw AppError.unauthorized('Session expired. Please sign in again.');
  return user;
}

module.exports = { register, login, logoutEverywhere, verifyToken, signToken };
