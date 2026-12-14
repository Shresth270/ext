// One-time setup: installs the three parts and creates backend/.env.
//   npm run setup
// Safe to run again: an existing backend/.env is kept as it is.
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const [major] = process.versions.node.split('.').map(Number);
if (major < 20) {
  console.error(`Node.js 20 or newer is needed (you have ${process.versions.node}).`);
  process.exit(1);
}

for (const part of ['backend', 'frontend', 'mock-portal', 'extension']) {
  console.log(`\n=== Installing ${part} ===`);
  const r = spawnSync(npm, ['install', '--no-audit', '--no-fund'], { cwd: path.join(root, part), stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) {
    console.error(`\nInstalling ${part} failed. Fix the error above and run "npm run setup" again.`);
    process.exit(1);
  }
}

const envFile = path.join(root, 'backend', '.env');
if (fs.existsSync(envFile)) {
  console.log('\nbackend/.env already exists: kept as it is.');
} else {
  let text = fs.readFileSync(path.join(root, 'backend', '.env.example'), 'utf8');
  const set = (key, value) => {
    text = text.replace(new RegExp(`^${key}=.*$`, 'm'), `${key}=${value}`);
  };
  set('JWT_SECRET', crypto.randomBytes(48).toString('base64'));
  set('CREDENTIAL_ENCRYPTION_KEY', crypto.randomBytes(32).toString('base64'));
  // The local mock portal runs on http://127.0.0.1:4010.
  set('ALLOW_INSECURE_PORTALS', 'true');
  set('ALLOW_PRIVATE_NETWORK_PORTALS', 'true');
  fs.writeFileSync(envFile, text);
  console.log('\nCreated backend/.env with new secrets (Chrome visible, one tab per application, mock portal allowed).');
}

console.log('\nDone. Make sure MongoDB is running, then start everything with:\n\n  npm run dev\n');
