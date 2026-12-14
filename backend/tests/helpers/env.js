// Must be required FIRST in every test file: sets a safe, isolated test
// environment before config/env.js is loaded.
const crypto = require('crypto');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET_TEST || crypto.randomBytes(48).toString('base64');
process.env.CREDENTIAL_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
process.env.MONGODB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/jm_test';
process.env.ALLOW_INSECURE_PORTALS = 'true';
process.env.ALLOW_PRIVATE_NETWORK_PORTALS = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';
process.env.BROWSER_HEADLESS = 'true';
process.env.UPLOAD_DIR = require('path').join(require('os').tmpdir(), `jm-test-uploads-${process.pid}`);
process.env.HUMAN_ACTION_TIMEOUT_MINUTES = '15';
process.env.AUTOPILOT_EMAIL_WAIT_SECONDS = '10';
process.env.AUTOPILOT_EMAIL_POLL_SECONDS = '0.3';
if (!process.env.BROWSER_EXECUTABLE_PATH && require('fs').existsSync('/usr/bin/google-chrome')) {
  process.env.BROWSER_EXECUTABLE_PATH = '/usr/bin/google-chrome';
}
