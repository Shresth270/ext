const { JobOpportunity } = require('../models');
const AppError = require('../utils/AppError');
const history = require('../services/application/applicationHistoryService');

async function list(req, res) {
  const jobs = await JobOpportunity.find({ user: req.user._id }).sort({ updatedAt: -1 }).limit(200);
  res.json({ jobs });
}

async function create(req, res) {
  const job = await JobOpportunity.create({ ...req.body, user: req.user._id });
  res.status(201).json({ job });
}

async function update(req, res) {
  const job = await JobOpportunity.findOneAndUpdate({ _id: req.params.id, user: req.user._id }, { $set: req.body }, { new: true, runValidators: true });
  if (!job) throw AppError.notFound('Job');
  res.json({ job });
}

async function remove(req, res) {
  const r = await JobOpportunity.deleteOne({ _id: req.params.id, user: req.user._id });
  if (!r.deletedCount) throw AppError.notFound('Job');
  res.status(204).end();
}

// Turn a saved job into an application (not started until the user starts it).
async function apply(req, res) {
  const job = await JobOpportunity.findOne({ _id: req.params.id, user: req.user._id });
  if (!job) throw AppError.notFound('Job');
  if (job.application) throw AppError.conflict('An application already exists for this job', 'ALREADY_EXISTS');
  const application = await history.create(req.user._id, {
    companyName: job.companyName,
    jobTitle: job.title,
    applicationUrl: job.url,
    adapterKey: 'auto',
    jobOpportunityId: job._id,
    resumeId: req.body?.resumeId || null,
  });
  res.status(201).json({ application });
}

module.exports = { list, create, update, remove, apply };
