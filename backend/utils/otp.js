const crypto = require('crypto');
const Otp = require('../models/otp');
const sendBrevoEmail = require('./sendBrevoEmail');
const { otpDigits: OTP_DIGIT_COUNT } = require('../../shared/authPolicy.json');

const createOtp = () => crypto.randomInt(0, 10 ** OTP_DIGIT_COUNT).toString().padStart(OTP_DIGIT_COUNT, '0');
const hashOtp = (code) =>
  crypto.createHmac('sha256', process.env.OTP_SECRET || process.env.JWT_SECRET).update(code).digest('hex');
const hashVerificationToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

const sendEmail = async (email, code, purpose, emailBuilder, senderName) => {
  const emailContent = emailBuilder({ code, purpose });
  await sendBrevoEmail({
    to: email,
    senderName,
    ...emailContent,
  });
};

const issueOtp = async (contact, purpose, emailBuilder, senderName = 'PaisaFlow') => {
  if (typeof contact !== 'string' || !contact.includes('@')) throw new TypeError('Email OTP requires a valid email address.');
  if (typeof emailBuilder !== 'function') throw new TypeError('An OTP email template is required.');
  const now = new Date();
  const existing = await Otp.findOne({ contact, purpose });
  if (existing && now.getTime() - existing.sentAt.getTime() < 60_000) {
    const error = new Error('Please wait before requesting another code.');
    error.status = 429;
    throw error;
  }

  const code = createOtp();
  const codeHash = hashOtp(code);
  await Otp.findOneAndUpdate(
    { contact, purpose },
    {
      $set: { contact, purpose, codeHash, attempts: 0, sentAt: now, expiresAt: new Date(now.getTime() + 5 * 60_000) },
      $unset: { verifiedAt: 1, verificationTokenHash: 1 },
    },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
  );
  try {
    await sendEmail(contact, code, purpose, emailBuilder, senderName);
  } catch (error) {
    await Otp.deleteOne({ contact, purpose, codeHash });
    throw error;
  }
};

const verifyOtp = async (contact, purpose, code) => {
  const record = await Otp.findOne({ contact, purpose });
  if (!record || record.expiresAt <= new Date() || record.attempts >= 5) return false;

  const supplied = hashOtp(String(code));
  const expectedBuffer = Buffer.from(record.codeHash, 'hex');
  const suppliedBuffer = Buffer.from(supplied, 'hex');
  if (expectedBuffer.length !== suppliedBuffer.length || !crypto.timingSafeEqual(expectedBuffer, suppliedBuffer)) {
    await Otp.updateOne({ _id: record._id, verifiedAt: { $exists: false } }, { $inc: { attempts: 1 } });
    return null;
  }

  const now = new Date();
  const verificationToken = crypto.randomBytes(32).toString('hex');
  const verifiedExpiresAt = new Date(Math.max(record.expiresAt.getTime(), now.getTime() + 10 * 60_000));
  const verified = await Otp.findOneAndUpdate(
    { _id: record._id, codeHash: record.codeHash, attempts: { $lt: 5 }, expiresAt: { $gt: now } },
    {
      $set: {
        verifiedAt: now,
        verificationTokenHash: hashVerificationToken(verificationToken),
        expiresAt: verifiedExpiresAt,
      },
    },
    { new: true }
  );
  return verified ? verificationToken : null;
};

const consumeVerifiedOtp = async (contact, purpose, verificationToken) => {
  if (typeof verificationToken !== 'string' || !/^[a-f0-9]{64}$/.test(verificationToken)) return false;
  const record = await Otp.findOneAndDelete({
    contact,
    purpose,
    verifiedAt: { $type: 'date' },
    verificationTokenHash: hashVerificationToken(verificationToken),
    expiresAt: { $gt: new Date() },
    attempts: { $lt: 5 },
  });
  return Boolean(record);
};

module.exports = { issueOtp, verifyOtp, consumeVerifiedOtp, OTP_DIGIT_COUNT };
