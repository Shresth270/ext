// Jobs the user has saved to apply to later (the "Job Opportunities" page).
const mongoose = require('mongoose');

const jobOpportunitySchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, trim: true, required: true, maxlength: 200 },
    companyName: { type: String, trim: true, required: true, maxlength: 120 },
    url: { type: String, trim: true, required: true, maxlength: 2048 },
    location: { type: String, trim: true, default: null },
    workMode: { type: String, enum: [null, 'REMOTE', 'HYBRID', 'ONSITE'], default: null },
    description: { type: String, default: null, maxlength: 20000 },
    notes: { type: String, default: null, maxlength: 2000 },
    status: { type: String, enum: ['SAVED', 'APPLYING', 'APPLIED', 'ARCHIVED'], default: 'SAVED' },
    application: { type: mongoose.Schema.Types.ObjectId, ref: 'Application', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('JobOpportunity', jobOpportunitySchema);
