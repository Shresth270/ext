const analyzer = require('../services/resume/resumeAnalyzerService');
const llm = require('../services/ai/llmClient');

async function analyze(req, res) {
  res.status(201).json({ analysis: await analyzer.analyzeResume(req.user._id, req.body) });
}

async function optimize(req, res) {
  res.status(201).json({ analysis: await analyzer.optimizeResume(req.user._id, req.body) });
}

async function list(req, res) {
  const kind = ['ANALYSIS', 'OPTIMIZATION'].includes(req.query.kind) ? req.query.kind : undefined;
  res.json({ analyses: await analyzer.listAnalyses(req.user._id, kind), provider: llm.providerName() });
}

module.exports = { analyze, optimize, list };
