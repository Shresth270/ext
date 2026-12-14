const mongoose = require('mongoose');
const { connectDB } = require('../../config/db');

// Each test file uses its own database, dropped at start.
async function useTestDb(name) {
  const base = process.env.MONGODB_URI.replace(/\/[^/]*$/, '');
  await connectDB(`${base}/jm_test_${name}`);
  await mongoose.connection.dropDatabase();
}

async function closeTestDb() {
  await mongoose.connection.dropDatabase().catch(() => {});
  await mongoose.disconnect();
}

module.exports = { useTestDb, closeTestDb };
