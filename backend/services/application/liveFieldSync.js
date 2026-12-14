// Edits made directly on the portal page (in the bot's Chrome tab, or through
// the website's live browser) are synced back: the form is re-read shortly
// after the person stops typing, so the website's field list matches the page.
const logger = require('../../config/logger');
const sessionManager = require('../browser/sessionManager');

const DEBOUNCE_MS = 600;
const timers = new Map();
const busy = new Set();
const again = new Set();
let started = false;

function schedule(applicationId) {
  const id = String(applicationId);
  clearTimeout(timers.get(id));
  timers.set(
    id,
    setTimeout(() => sync(id), DEBOUNCE_MS)
  );
}

async function sync(id) {
  timers.delete(id);
  if (busy.has(id)) {
    again.add(id); // edits arrived during a sync: run once more afterwards
    return;
  }
  busy.add(id);
  try {
    // Required here (not at the top) to avoid a require cycle with the workflow.
    await require('./applicationWorkflowService').syncFromPage(id);
  } catch (err) {
    logger.warn('Syncing edits from the page failed', { applicationId: id, err: err.message });
  } finally {
    busy.delete(id);
    if (again.delete(id)) schedule(id);
  }
}

function start() {
  if (started) return;
  started = true;
  sessionManager.onUserEdit(schedule);
}

// Tests: wait until pending syncs are done.
async function idle(applicationId) {
  const id = String(applicationId);
  for (let i = 0; i < 100 && (timers.has(id) || busy.has(id)); i += 1) await new Promise((r) => setTimeout(r, 100));
}

// Before the bot starts working on the page: drop a pending re-read and wait
// for one in progress, so the two never work on the page at the same time.
async function settle(applicationId) {
  const id = String(applicationId);
  clearTimeout(timers.get(id));
  timers.delete(id);
  again.delete(id);
  for (let i = 0; i < 300 && busy.has(id); i += 1) await new Promise((r) => setTimeout(r, 100));
}

module.exports = { start, idle, schedule, settle };
