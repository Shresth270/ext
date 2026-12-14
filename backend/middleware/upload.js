// Multer configuration for document uploads.
// Files are kept in memory first so we can check the real file signature
// (magic bytes) before writing anything to disk; the extension and MIME type
// sent by the browser are not trusted on their own.
const multer = require('multer');
const env = require('../config/env');

const ALLOWED = {
  '.pdf': ['application/pdf'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  '.doc': ['application/msword'],
  '.txt': ['text/plain'],
  '.rtf': ['application/rtf', 'text/rtf'],
  '.png': ['image/png'],
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
});

module.exports = { upload, ALLOWED };
