const { z } = require('zod');
const { ISO_RE } = require('../utils/dates');

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid id');
const isoDate = z
  .union([z.string().regex(ISO_RE, 'Use YYYY-MM-DD'), z.literal(''), z.null()])
  .transform((v) => (v === '' ? null : v));
// NOTE: every optional transform below keeps `undefined` as undefined, so a
// partial update never clears a value the client did not send.
const optText = (max = 500) =>
  z
    .union([z.string().max(max), z.null()])
    .optional()
    .transform((v) => (typeof v === 'string' ? v.trim() || null : v));
const yesNo = z.union([z.boolean(), z.null()]).optional();
const money = z.union([z.number().int().min(0).max(1e10), z.null()]).optional();
const count = z.union([z.number().min(0).max(1e6), z.null()]).optional();
const idParam = z.object({ id: objectId });

module.exports = { objectId, isoDate, optText, yesNo, money, count, idParam };
