// Turns any thrown error into a safe JSON response. Unknown errors become a
// generic 500 with no stack trace or internals in the body; the full error
// (redacted) goes to the server log with the request id.
const mongoose = require('mongoose');
const multer = require('multer');
const AppError = require('../utils/AppError');
const logger = require('../config/logger');

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, _next) {
  let error = err;

  if (err instanceof mongoose.Error.CastError) {
    error = AppError.badRequest(`Invalid ${err.path}`, undefined, 'INVALID_ID');
  } else if (err instanceof mongoose.Error.ValidationError) {
    const details = Object.values(err.errors).map((e) => ({ path: e.path, message: e.message }));
    error = AppError.badRequest('Some inputs are invalid', details, 'VALIDATION_ERROR');
  } else if (err && err.code === 11000) {
    error = AppError.conflict('This record already exists', 'DUPLICATE');
  } else if (err instanceof multer.MulterError) {
    const code = err.code === 'LIMIT_FILE_SIZE' ? 'FILE_SIZE_REJECTED' : 'UPLOAD_ERROR';
    error = AppError.badRequest(err.code === 'LIMIT_FILE_SIZE' ? 'File is too large' : 'Upload failed', undefined, code);
  } else if (err && err.type === 'entity.parse.failed') {
    error = AppError.badRequest('Malformed JSON body', undefined, 'BAD_JSON');
  }

  if (!(error instanceof AppError)) {
    logger.error('Unhandled error', { requestId: req.id, path: req.originalUrl, err });
    error = new AppError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');
  }

  res.status(error.status).json({
    error: { code: error.code, message: error.message, details: error.details, requestId: req.id },
  });
}

function notFound(req, res) {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: `No route for ${req.method} ${req.path}` } });
}

module.exports = { errorHandler, notFound };
