const mongoose = require('mongoose');

const transactionSyncEventSchema = new mongoose.Schema({
  eventId: { type: String, required: true, unique: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  entity: { type: String, enum: ['transaction', 'profile'], required: true },
  operation: { type: String, required: true, maxlength: 40 },
  recordId: { type: String, default: '' },
  originClientId: { type: String, default: '', maxlength: 80 },
  payload: { type: mongoose.Schema.Types.Mixed, default: null },
  createdAt: { type: Date, default: Date.now },
}, { versionKey: false });

transactionSyncEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 86400 });

module.exports = mongoose.models?.TransactionSyncEvent ||
  mongoose.model('TransactionSyncEvent', transactionSyncEventSchema);
