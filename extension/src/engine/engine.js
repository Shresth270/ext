// The form engine shared with the website. The build (build.mjs) points the
// mapper's dictionary and resolvers at the extension's versions above, so
// the extension and the website read and answer forms the same way.
const { inspectPageInBrowser } = require('../../../backend/services/browser/pageInspector');
const { finalizeFields } = require('../../../backend/services/browser/formDetector');
const { mapFields } = require('../../../backend/services/browser/fieldMapper');
const { resolveAdapter } = require('../../../backend/services/browser/adapters');
const { matchOption } = require('../../../backend/services/browser/optionMatcher');
const memoryMatch = require('../../../backend/services/memory/memoryMatch');
const { normalizeLabel, normalizeOption } = require('../../../backend/utils/normalize');

module.exports = { inspectPageInBrowser, finalizeFields, mapFields, resolveAdapter, matchOption, memoryMatch, normalizeLabel, normalizeOption };
