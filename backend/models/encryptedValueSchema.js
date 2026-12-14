// Shape of an AES-256-GCM ciphertext produced by credentialVault.encrypt().
const mongoose = require('mongoose');

module.exports = new mongoose.Schema(
  {
    v: { type: Number, required: true }, // key version, for key rotation
    iv: { type: String, required: true },
    tag: { type: String, required: true },
    data: { type: String, required: true },
  },
  { _id: false }
);
