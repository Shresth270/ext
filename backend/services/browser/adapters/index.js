// Chooses the adapter for a portal: the one the user picked, or the first
// whose matches() accepts the host / page text, falling back to generic.
const generic = require('./genericAdapter');
const indigo = require('./indigoAdapter');

const ADAPTERS = { indigo, generic };
const ORDER = [indigo]; // company adapters first, generic last

function resolveAdapter(adapterKey, { host, text } = {}) {
  if (adapterKey && adapterKey !== 'auto' && ADAPTERS[adapterKey]) return ADAPTERS[adapterKey];
  return ORDER.find((a) => a.matches({ host, text })) || generic;
}

function getAdapter(key) {
  return ADAPTERS[key] || generic;
}

module.exports = { resolveAdapter, getAdapter, ADAPTERS };
