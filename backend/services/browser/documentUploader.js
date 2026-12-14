// Attaches documents to file inputs and checks that the portal accepted them.
// Only the document chosen for this application (or the default resume) is
// ever uploaded; unrelated files are never attached.
const { fillField, readValidity, FillError } = require('./formFiller');

const TYPE_REJECTED = /(file type|format|extension).*(not (allowed|supported|accepted)|invalid)|only .*(pdf|doc|docx).*(allowed|accepted)/i;
const SIZE_REJECTED = /(file|size).*(too large|exceeds|maximum|max(imum)? size)|larger than/i;

async function uploadDocument(page, field, fill) {
  const shownName = await fillField(page, field, fill);
  // Give client-side validation a moment to run, then look for errors.
  await page.waitForTimeout(400);
  const message = await readValidity(page, field);
  if (message && TYPE_REJECTED.test(message)) throw new FillError('FILE_TYPE_REJECTED', message);
  if (message && SIZE_REJECTED.test(message)) throw new FillError('FILE_SIZE_REJECTED', message);
  return shownName;
}

module.exports = { uploadDocument };
