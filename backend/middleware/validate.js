// Validates req.body / req.query / req.params against a zod schema and
// replaces them with the parsed (typed, trimmed, defaulted) values.
// Unknown keys are stripped, so clients cannot sneak extra fields into
// Mongo updates (mass-assignment protection).
const AppError = require('../utils/AppError');

function validate(schemas) {
  return (req, _res, next) => {
    for (const part of ['params', 'query', 'body']) {
      if (!schemas[part]) continue;
      const result = schemas[part].safeParse(req[part] ?? {});
      if (!result.success) {
        const details = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
        return next(AppError.badRequest('Some inputs are invalid', details, 'VALIDATION_ERROR'));
      }
      if (part === 'query') {
        // req.query is a getter in Express 5; keep a parsed copy instead.
        req.validatedQuery = result.data;
      } else {
        req[part] = result.data;
      }
    }
    return next();
  };
}

module.exports = { validate };
