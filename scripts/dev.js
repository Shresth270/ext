// Starts all three parts in one window:
//   backend      http://localhost:5000
//   website      http://localhost:5173   <- open this
//   mock portal  http://127.0.0.1:4010
// Ctrl+C stops all of them.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const win = process.platform === 'win32';
const npm = win ? 'npm.cmd' : 'npm';

for (const part of ['backend', 'frontend', 'mock-portal']) {
  if (!fs.existsSync(path.join(root, part, 'node_modules'))) {
    console.error(`${part} is not installed yet. Run "npm run setup" first.`);
    process.exit(1);
  }
}
if (!fs.existsSync(path.join(root, 'backend', '.env'))) {
  console.error('backend/.env is missing. Run "npm run setup" first.');
  process.exit(1);
}

const parts = [
  { name: 'backend ', dir: 'backend', args: ['run', 'dev'], color: 36 },
  { name: 'website ', dir: 'frontend', args: ['run', 'dev'], color: 35 },
  { name: 'mock    ', dir: 'mock-portal', args: ['start'], color: 33 },
];
const children = [];
for (const p of parts) {
  const child = spawn(npm, p.args, { cwd: path.join(root, p.dir), shell: win, env: process.env, detached: !win });
  const tag = `\x1b[${p.color}m[${p.name}]\x1b[0m `;
  for (const stream of [child.stdout, child.stderr]) {
    let buf = '';
    stream.on('data', (d) => {
      buf += d;
      const lines = buf.split(/\r?\n/);
      buf = lines.pop();
      for (const line of lines) if (line.trim()) process.stdout.write(tag + line + '\n');
    });
  }
  child.on('exit', (code) => process.stdout.write(`${tag}stopped${code ? ` (exit ${code})` : ''}\n`));
  children.push(child);
}
console.log('\nStarting… open http://localhost:5173 when the website line says "ready".\n');

function stopAll() {
  for (const c of children) {
    if (c.exitCode !== null) continue;
    if (win) spawnSync('taskkill', ['/pid', String(c.pid), '/T', '/F'], { stdio: 'ignore' });
    else {
      try {
        process.kill(-c.pid, 'SIGTERM'); // the whole group: npm and the server it started
      } catch {
        /* already stopped */
      }
    }
  }
  setTimeout(() => process.exit(0), 500);
}
process.on('SIGINT', stopAll);
process.on('SIGTERM', stopAll);
