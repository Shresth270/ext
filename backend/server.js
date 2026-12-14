// Process entry point: connect to MongoDB, start HTTP + WebSocket, start
// background jobs, and shut everything down cleanly on SIGINT/SIGTERM.
const http = require('http');
const env = require('./config/env');
const logger = require('./config/logger');
const { connectDB, disconnectDB } = require('./config/db');
const { createApp } = require('./app');
const { attachHandoffSocket } = require('./ws/handoffSocket');
const { startJobs, stopJobs } = require('./jobs');
const sessionManager = require('./services/browser/sessionManager');
const browserManager = require('./services/browser/browserManager');
const { Application } = require('./models');

async function markInterruptedRuns() {
  // Runs that were in progress when the process stopped: their browser is
  // gone. Keep progress and let the user resume.
  await sessionManager.markOrphanedSessionsLost();
  await Application.updateMany(
    { running: true },
    { $set: { running: false, lastError: { code: 'SESSION_LOST', message: 'The server restarted. Progress was saved; click Retry to continue.', at: new Date() } } }
  );
}

async function main() {
  await connectDB();
  await markInterruptedRuns();
  const server = http.createServer(createApp());
  attachHandoffSocket(server);
  server.listen(env.PORT, () => {
    logger.info(`API listening on :${env.PORT}`);
    const { browserName } = require('./services/browser/browserManager');
    const name = browserName();
    logger.info(`Bot browser: ${name}, ${env.BROWSER_HEADLESS ? 'hidden' : 'visible'}, ${env.BROWSER_WINDOW_MODE === 'tabs' ? 'one tab per application' : 'separate browser per application'}`);
    if (!/Google Chrome/.test(name)) logger.warn('BROWSER_EXECUTABLE_PATH is not Google Chrome. Leave it empty in backend/.env to use your installed Google Chrome.');
  });
  startJobs();

  const shutdown = async (signal) => {
    logger.info(`Received ${signal}, shutting down`);
    stopJobs();
    server.close();
    await sessionManager.closeAll();
    await browserManager.shutdown();
    await disconnectDB();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.error('Failed to start', { err });
  process.exit(1);
});
