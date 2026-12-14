// Re-reads fields from the live page and decides whether a form is ready.
//
// Used after the user fills something by hand (in our UI or directly in the
// live browser) and again right before submission. The page is the source of
// truth: what matters is what the portal will actually receive.
const { ApplicationField } = require('../../models');
const { readValue, readValidity } = require('./formFiller');

const BLANK_STATUSES = ['NEEDS_USER_INPUT', 'OPTIONAL_NOT_FILLED', 'AMBIGUOUS_MAPPING', 'UNSUPPORTED_FIELD', 'VALIDATION_ERROR', 'NEEDS_USER_CONFIRMATION', 'WAITING_FOR_VERIFICATION'];

function hasValue(field, value) {
  if (value === null || value === undefined) return false;
  if (field.controlType === 'checkbox') return value === 'true';
  return String(value).trim() !== '';
}

/**
 * Re-read every field of one phase from the page and update its status.
 * Returns the number of fields whose status changed.
 */
async function rescanFields(page, applicationId, phase) {
  const fields = await ApplicationField.find({ application: applicationId, phase });
  let changed = 0;
  for (const f of fields) {
    if (f.controlType === 'password') continue; // never read back passwords
    let value;
    try {
      value = await readValue(page, f);
    } catch {
      // The field disappeared (conditional field hidden again, section removed).
      if (f.status === 'FILLED') continue;
      if (f.required !== true && f.status !== 'OPTIONAL_NOT_FILLED') {
        f.status = 'OPTIONAL_NOT_FILLED';
        f.reason = 'No longer shown on the page';
        changed += 1;
        await f.save();
      }
      continue;
    }
    const message = await readValidity(page, f);
    const before = f.status;
    f.lastValidatedAt = new Date();

    if (hasValue(f, value)) {
      if (message) {
        f.status = 'VALIDATION_ERROR';
        f.validationMessage = message;
        f.reason = `The portal reports: ${message}`;
      } else if (f.status === 'NEEDS_USER_CONFIRMATION' && f.value !== null && String(value) === String(f.value)) {
        // Unchanged since detection (pre-filled by the portal): still needs
        // the user's explicit confirmation.
      } else if (BLANK_STATUSES.includes(f.status)) {
        // The user completed it (in the live browser or via our UI). Typing a
        // value themselves is an explicit decision, including for
        // declarations they ticked personally.
        f.status = 'FILLED';
        f.userProvided = true;
        f.confirmedByUser = true;
        f.reason = 'Completed by you';
        f.validationMessage = null;
      } else {
        f.validationMessage = null;
      }
      f.value = f.controlType === 'password' ? null : String(value).slice(0, 2000);
    } else if (f.status === 'FILLED') {
      f.value = null;
      f.status = f.required === false ? 'OPTIONAL_NOT_FILLED' : 'NEEDS_USER_INPUT';
      f.reason = 'The value was cleared on the page';
    } else if (message && f.status !== 'VALIDATION_ERROR') {
      f.status = 'VALIDATION_ERROR';
      f.validationMessage = message;
      f.reason = `The portal reports: ${message}`;
    }
    if (f.status !== before) changed += 1;
    await f.save();
  }
  return changed;
}

/**
 * Everything that blocks submission of a phase, as user-facing problems.
 */
async function readinessProblems(applicationId, phase) {
  const fields = await ApplicationField.find({ application: applicationId, phase }).lean();
  const problems = [];
  for (const f of fields) {
    if (f.skippedByUser) continue;
    if (f.status === 'VALIDATION_ERROR') problems.push({ fieldId: f._id, label: f.label, section: f.section, problem: f.validationMessage || 'Validation error' });
    else if (f.status === 'NEEDS_USER_CONFIRMATION') problems.push({ fieldId: f._id, label: f.label, section: f.section, problem: 'Waiting for your confirmation' });
    else if (['NEEDS_USER_INPUT', 'AMBIGUOUS_MAPPING', 'UNSUPPORTED_FIELD'].includes(f.status) && (f.required !== false || f.learnable)) {
      const problem = f.learnable
        ? `New question — answer it once${f.required ? '' : ' (or leave it blank)'} and the bot will remember it`
        : f.required
          ? 'Required field is empty'
          : 'May be required — fill it or mark it as reviewed';
      problems.push({ fieldId: f._id, label: f.label, section: f.section, problem, learnable: Boolean(f.learnable) });
    }
  }
  return problems;
}

module.exports = { rescanFields, readinessProblems, hasValue };
