const mongoose = require('mongoose');

const settlementSchema = new mongoose.Schema({
  idempotencyKey: { type: String, trim: true, maxlength: 80, default: '' },
  amountPaise: { type: Number, required: true, min: 1 },
  date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  paymentMode: { type: String, enum: ['UPI', 'Cash', 'Cheque'], required: true },
  note: { type: String, trim: true, maxlength: 500, default: '' },
}, { timestamps: true, versionKey: false });

const transactionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  idempotencyKey: { type: String, required: true, maxlength: 80 },
  type: { type: String, enum: ['income', 'expenditure', 'collect', 'pay'], required: true },
  name: { type: String, trim: true, maxlength: 120, required: true },
  phone: { type: String, trim: true, maxlength: 30, default: '' },
  phoneKey: { type: String, trim: true, maxlength: 15, default: '' },
  amountPaise: { type: Number, required: true, min: 1, max: Number.MAX_SAFE_INTEGER },
  remainingPaise: { type: Number, required: true, min: 0, max: Number.MAX_SAFE_INTEGER },
  paymentMode: { type: String, enum: ['UPI', 'Cash', 'Cheque'], required: true },
  category: { type: String, trim: true, maxlength: 80, default: '' },
  date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  time: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/, default: '' },
  dueDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/, default: '' },
  status: { type: String, enum: ['pending', 'settled', 'completed'], required: true },
  remindMe: { type: Boolean, default: false },
  note: { type: String, trim: true, maxlength: 1000, default: '' },
  settlements: { type: [settlementSchema], default: [] },
  deletedAt: { type: Date, default: null },
  expiresAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });

transactionSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });
transactionSchema.index({ userId: 1, date: -1, createdAt: -1, _id: -1 });
transactionSchema.index({ userId: 1, type: 1, status: 1, date: -1 });
transactionSchema.index({ userId: 1, phoneKey: 1 });
transactionSchema.index({ deletedAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

module.exports = mongoose.models?.Transaction || mongoose.model('Transaction', transactionSchema);
