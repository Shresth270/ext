// Stores resumes, cover letters and additional documents.
//
// Safety checks before anything is written to disk:
//  1. extension must be on the allow-list
//  2. the file's first bytes ("magic number") must match that extension,
//     so a renamed .exe cannot pass as a .pdf
//  3. the stored file name is random; the original name is only metadata
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const env = require('../../config/env');
const AppError = require('../../utils/AppError');
const { Resume, User } = require('../../models');
const { ALLOWED } = require('../../middleware/upload');
const { extractText } = require('../resume/resumeTextExtractor');

const UPLOAD_ROOT = path.resolve(env.UPLOAD_DIR);

function sniffMatches(ext, buf) {
  const head = buf.subarray(0, 8);
  switch (ext) {
    case '.pdf':
      return head.subarray(0, 5).toString('latin1') === '%PDF-';
    case '.docx':
      return head[0] === 0x50 && head[1] === 0x4b; // ZIP container "PK"
    case '.doc':
      return head.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0])); // OLE2
    case '.png':
      return head.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case '.jpg':
    case '.jpeg':
      return head[0] === 0xff && head[1] === 0xd8;
    case '.rtf':
      return head.subarray(0, 5).toString('latin1') === '{\\rtf';
    case '.txt':
      return !buf.subarray(0, 4096).includes(0);
    default:
      return false;
  }
}

function userDir(userId) {
  return path.join(UPLOAD_ROOT, String(userId));
}

async function storeDocument(userId, file, { category, label, makeDefault }) {
  if (!file) throw AppError.badRequest('Choose a file to upload');
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (!ALLOWED[ext]) {
    throw AppError.badRequest(`File type ${ext || '(none)'} is not supported. Use PDF, DOCX, DOC, RTF, TXT, PNG or JPG.`, undefined, 'FILE_TYPE_REJECTED');
  }
  if (category === 'RESUME' && !['.pdf', '.docx', '.doc', '.rtf', '.txt'].includes(ext)) {
    throw AppError.badRequest('Resumes must be PDF, DOCX, DOC, RTF or TXT', undefined, 'FILE_TYPE_REJECTED');
  }
  if (!sniffMatches(ext, file.buffer)) {
    throw AppError.badRequest('The file contents do not match its extension', undefined, 'FILE_TYPE_REJECTED');
  }

  const storedName = `${crypto.randomUUID()}${ext}`;
  await fs.mkdir(userDir(userId), { recursive: true });
  await fs.writeFile(path.join(userDir(userId), storedName), file.buffer, { mode: 0o600 });

  let extractedText = null;
  if (category === 'RESUME') {
    extractedText = await extractText(file.buffer, ext).catch(() => null);
  }

  const existingCount = await Resume.countDocuments({ user: userId, category });
  const doc = await Resume.create({
    user: userId,
    category,
    label: label || path.basename(file.originalname, ext).slice(0, 120),
    originalName: path.basename(file.originalname).slice(0, 255),
    storedName,
    mimeType: ALLOWED[ext][0],
    extension: ext,
    sizeBytes: file.size,
    sha256: crypto.createHash('sha256').update(file.buffer).digest('hex'),
    extractedText,
    isDefault: false,
  });
  if (makeDefault || existingCount === 0) await setDefault(userId, doc._id);
  return Resume.findById(doc._id);
}

async function setDefault(userId, docId) {
  const doc = await Resume.findOne({ _id: docId, user: userId });
  if (!doc) throw AppError.notFound('Document');
  await Resume.updateMany({ user: userId, category: doc.category }, { $set: { isDefault: false } });
  doc.isDefault = true;
  await doc.save();
  if (doc.category === 'RESUME') await User.updateOne({ _id: userId }, { $set: { 'settings.defaultResume': doc._id } });
  return doc;
}

async function listDocuments(userId, category) {
  const q = { user: userId };
  if (category) q.category = category;
  return Resume.find(q).sort({ category: 1, isDefault: -1, createdAt: -1 });
}

async function getOwnedDocument(userId, docId, { withText = false } = {}) {
  const query = Resume.findOne({ _id: docId, user: userId });
  if (withText) query.select('+extractedText');
  const doc = await query;
  if (!doc) throw AppError.notFound('Document');
  return doc;
}

// Absolute path of the stored file, checked to be inside the user's folder.
function filePathFor(doc) {
  const p = path.join(userDir(doc.user), doc.storedName);
  if (!p.startsWith(userDir(doc.user) + path.sep)) throw AppError.forbidden();
  return p;
}

async function updateDocument(userId, docId, { label, makeDefault }) {
  const doc = await getOwnedDocument(userId, docId);
  if (label) doc.label = label;
  await doc.save();
  if (makeDefault) await setDefault(userId, docId);
  return Resume.findById(docId);
}

async function deleteDocument(userId, docId) {
  const doc = await getOwnedDocument(userId, docId);
  await fs.rm(filePathFor(doc), { force: true });
  await doc.deleteOne();
  if (doc.isDefault) {
    const next = await Resume.findOne({ user: userId, category: doc.category }).sort({ createdAt: -1 });
    if (next) await setDefault(userId, next._id);
    else if (doc.category === 'RESUME') await User.updateOne({ _id: userId }, { $set: { 'settings.defaultResume': null } });
  }
}

module.exports = {
  storeDocument,
  listDocuments,
  getOwnedDocument,
  filePathFor,
  setDefault,
  updateDocument,
  deleteDocument,
  sniffMatches,
};
