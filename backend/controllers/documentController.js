const documentService = require('../services/documents/documentService');

async function upload(req, res) {
  const doc = await documentService.storeDocument(req.user._id, req.file, req.body);
  res.status(201).json({ document: doc });
}

async function list(req, res) {
  const documents = await documentService.listDocuments(req.user._id, req.validatedQuery?.category);
  res.json({ documents });
}

async function update(req, res) {
  const document = await documentService.updateDocument(req.user._id, req.params.id, req.body);
  res.json({ document });
}

async function remove(req, res) {
  await documentService.deleteDocument(req.user._id, req.params.id);
  res.status(204).end();
}

// Owner-only download. Content-Disposition forces a download so an uploaded
// file can never be rendered as a page on our origin.
async function download(req, res) {
  const doc = await documentService.getOwnedDocument(req.user._id, req.params.id);
  res.setHeader('Content-Type', doc.mimeType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.download(documentService.filePathFor(doc), doc.originalName);
}

module.exports = { upload, list, update, remove, download };
