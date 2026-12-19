const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, trim: true, lowercase: true, unique: true, sparse: true },
    contactPhone: { type: String, trim: true, maxlength: 16 },
    passwordHash: { type: String, required: true, select: false },
    passwordMode: { type: String, enum: ['alphanumeric', 'numeric'], default: 'alphanumeric' },
    passwordDigitLength: { type: Number, min: 6, max: 6, default: null },
    role: { type: String, default: 'user' },
    isActive: { type: Boolean, default: true },
    isDeleted: { type: Boolean, default: false, index: true },
    deletedAt: { type: Date },
  },
  { timestamps: true, versionKey: false }
);

userSchema.set('toJSON', {
  transform(_doc, value) {
    value.id = value._id.toString();
    delete value._id;
    delete value.passwordHash;
    return value;
  },
});

module.exports = mongoose.models?.User || mongoose.model('User', userSchema);
