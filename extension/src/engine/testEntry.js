// Bundle entry for the Node tests: the exact engine the extension ships.
const engine = require('./engine');
const { DICTIONARY } = require('./dictionary');
const resolvers = require('./resolvers');
const memoryStore = require('../shared/memoryStore');
const company = require('../shared/company');

module.exports = { ...engine, DICTIONARY, resolve: resolvers.resolve, memoryStore, company };
