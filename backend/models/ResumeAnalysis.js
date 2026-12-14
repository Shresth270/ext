const mongoose = require('mongoose');

const resumeAnalysisSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    resume: { type: mongoose.Schema.Types.ObjectId, ref: 'Resume', required: true },
    kind: { type: String, enum: ['ANALYSIS', 'OPTIMIZATION'], required: true },
    targetTitle: { type: String, trim: true, default: null },
    jobDescription: { type: String, default: null },
    provider: { type: String, enum: ['heuristic', 'gemini', 'openai'], required: true },
    score: { type: Number, min: 0, max: 100, default: null },
    sectionScores: { type: Map, of: Number, default: {} },
    findings: [
      {
        severity: { type: String, enum: ['info', 'warning', 'critical'] },
        area: String,
        message: String,
        _id: false,
      },
    ],
    keywords: {
      matched: [String],
      missing: [String],
    },
    // Optimizer output: suggested rewrites of existing bullet points. The
    // optimizer is instructed never to invent experience.
    suggestions: [
      {
        original: String,
        suggested: String,
        reason: String,
        _id: false,
      },
    ],
    summary: { type: String, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('ResumeAnalysis', resumeAnalysisSchema);
