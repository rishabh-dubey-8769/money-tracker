const User = require('../models/user');
const { issueOtp, verifyOtp, consumeVerifiedOtp, OTP_DIGIT_COUNT } = require('../utils/otp');
const { hashPassword } = require('../utils/password');
const { generateToken, generateRefreshToken, cookieOptions, refreshCookieOptions } = require('../utils/generateToken');
const { publishUserSyncEvent } = require('../utils/transactionSync');
const { MutationTimeoutError, createMutationDeadline, runMutationQuery } = require('../utils/mutationDeadline');
const { loginUser, me, getSession, refreshSession, logout } = require('./authController');

const EXISTING_ACCOUNT_MESSAGE = 'This email already has an account in the database connected to PaisaFlow. Sign in or use Forgot password. If you have not completed signup, check that backend DB_URI points to your PaisaFlow database; failed OTP delivery does not create an account.';

const isEmail = (email) => typeof email === 'string' &&
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) &&
  email.trim().length <= 254;
const normalizedEmail = (email) => email.trim().toLowerCase();
const PASSWORD_MODES = new Set(['alphanumeric', 'numeric']);
const normalizePasswordMode = (mode) => mode == null ? 'alphanumeric' : mode;
const resetPasswordMode = (mode, password) =>
  mode == null && typeof password === 'string' && /^\d{6}$/.test(password)
    ? 'numeric'
    : normalizePasswordMode(mode);
const validPassword = (password, mode) => typeof password === 'string' &&
  (mode === 'numeric'
    ? /^\d{6}$/.test(password)
    : mode === 'alphanumeric' && password.length >= 8 && password.length <= 128);
const passwordDigitLength = (password, mode) => mode === 'numeric' ? password.length : null;
const userResponse = (user) => {
  const serialized = typeof user.toJSON === 'function' ? user.toJSON() : user;
  return {
    id: String(user._id || user.id),
    name: serialized.name,
    email: serialized.email,
    phone: serialized.contactPhone || '',
    role: serialized.role,
    passwordMode: user.passwordMode || 'alphanumeric',
    passwordDigitLength: user.passwordMode === 'numeric'
      ? Number(user.passwordDigitLength || 0) || null
      : null,
  };
};
const issueSession = (res, user) => {
  res.cookie('token', generateToken(user.id), cookieOptions());
  res.cookie('refreshToken', generateRefreshToken(user.id), refreshCookieOptions());
};
const sendError = (res, status, message, field) => res.status(status).json({
  success: false,
  message,
  ...(field ? { field } : {}),
});

const buildTrackerOtpEmail = ({ code, purpose }) => {
  const action = purpose === 'reset_password' ? 'reset your password'
    : purpose === 'change_email' ? 'change your PaisaFlow sign-in email'
      : 'verify your email and finish signing up';
  return {
    subject: `PaisaFlow | ${purpose === 'reset_password' ? 'Password reset code' : purpose === 'change_email' ? 'Email change code' : 'Email verification code'}`,
    text: `Your PaisaFlow code to ${action} is ${code}. It expires in 5 minutes. Never share this code.`,
    html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:32px auto;padding:28px;border:1px solid #26314a;border-radius:16px;background:#0b1021;color:#eaf1ff"><p style="color:#67d9fb;font-weight:bold">PAISAFLOW</p><h1 style="font-size:22px">Email verification</h1><p>Use this code to ${action}:</p><p style="padding:14px;border-radius:10px;background:#111a2e;color:#6ee7d2;text-align:center;font-size:30px;font-weight:bold;letter-spacing:8px">${code}</p><p style="color:#9aa7bf;font-size:13px">This code expires in 5 minutes. Never share it with anyone.</p></div>`,
  };
};

const login = (req, res, next) => {
  if (!isEmail(req.body?.email) || Object.hasOwn(req.body || {}, 'phone')) {
    return sendError(res, 400, 'Enter a valid email address and password.');
  }
  return loginUser({ ...req, body: { email: normalizedEmail(req.body.email), password: req.body.password } }, res, next);
};

const sendOtp = async (req, res, next) => {
  try {
    const { email, purpose } = req.body || {};
    if (!isEmail(email) || !['register', 'reset_password'].includes(purpose)) {
      return sendError(res, 400, 'Enter a valid email and OTP purpose.');
    }
    const normalized = normalizedEmail(email);
    const user = purpose === 'reset_password' ? await User.findOne({ email: normalized }) : null;
    if (purpose === 'reset_password' && (!user || !user.isActive || user.isDeleted)) {
      return res.json({ success: true, message: 'If this email is eligible, a verification code will be sent.' });
    }
    await issueOtp(normalized, purpose, buildTrackerOtpEmail, 'PaisaFlow');
    return res.json({ success: true, message: 'Verification code sent. It expires in 5 minutes.' });
  } catch (error) {
    return next(error);
  }
};

const verifyEmailOtp = async (req, res, next) => {
  try {
    const { email, purpose, otp } = req.body || {};
    if (!isEmail(email) || !['register', 'reset_password'].includes(purpose) ||
      !new RegExp(`^\\d{${OTP_DIGIT_COUNT}}$`).test(String(otp || ''))) {
      return sendError(res, 400, `Enter your email and the ${OTP_DIGIT_COUNT}-digit verification code.`);
    }
    const normalized = normalizedEmail(email);
    const user = purpose === 'reset_password' ? await User.findOne({ email: normalized }) : null;
    if (purpose === 'reset_password' && (!user || !user.isActive || user.isDeleted)) {
      return sendError(res, 400, 'Verification code is invalid or expired.');
    }
    const verificationToken = await verifyOtp(normalized, purpose, otp);
    if (!verificationToken) return sendError(res, 400, 'Verification code is invalid or expired.');
    if (purpose === 'register') {
      const existingUser = await User.findOne({ email: normalized });
      if (existingUser) {
        await consumeVerifiedOtp(normalized, purpose, verificationToken);
        return sendError(res, 409, EXISTING_ACCOUNT_MESSAGE);
      }
    }
    return res.json({ success: true, message: 'Email verified.', verificationToken });
  } catch (error) {
    return next(error);
  }
};

const register = async (req, res, next) => {
  try {
    const { name, email, password, verificationToken } = req.body || {};
    const passwordMode = normalizePasswordMode(req.body?.passwordMode);
    const trimmedName = typeof name === 'string' ? name.trim() : '';
    if (!trimmedName || trimmedName.length > 80 || !isEmail(email) ||
      !PASSWORD_MODES.has(passwordMode) || !validPassword(password, passwordMode)) {
      return sendError(res, 400, 'Enter your name, a valid email, and a password that meets the selected mode requirements.');
    }
    const normalized = normalizedEmail(email);
    if (await User.exists({ email: normalized })) return sendError(res, 409, EXISTING_ACCOUNT_MESSAGE);
    if (!(await consumeVerifiedOtp(normalized, 'register', verificationToken))) {
      return sendError(res, 400, 'Verify your email before creating the account.');
    }
    const user = await User.create({
      name: trimmedName,
      email: normalized,
      passwordHash: await hashPassword(password),
      passwordMode,
      passwordDigitLength: passwordDigitLength(password, passwordMode),
      role: 'user',
    });
    issueSession(res, user);
    return res.status(201).json({ success: true, message: 'Account created.', user: userResponse(user) });
  } catch (error) {
    if (error.code === 11000) return sendError(res, 409, EXISTING_ACCOUNT_MESSAGE);
    return next(error);
  }
};

const resetPassword = async (req, res, next) => {
  try {
    const body = req.body || {};
    const { email, verificationToken } = body;
    const password = body.password ?? body.newPassword;
    const passwordMode = resetPasswordMode(body.passwordMode, password);
    if (Object.hasOwn(body, 'password') && Object.hasOwn(body, 'newPassword') &&
      body.password !== body.newPassword) {
      return sendError(res, 400, 'Password fields do not match.', 'password');
    }
    if (!isEmail(email)) return sendError(res, 400, 'Enter a valid email address.', 'email');
    if (!PASSWORD_MODES.has(passwordMode)) {
      return sendError(res, 400, 'Choose a supported password mode.', 'password');
    }
    if (typeof password !== 'string') {
      return sendError(res, 400, 'Send the password as text so all six digits, including leading zeroes, are preserved.', 'password');
    }
    if (!validPassword(password, passwordMode)) {
      const message = passwordMode === 'numeric'
        ? 'A numeric password must contain exactly six digits (0-9).'
        : 'An alphanumeric password must be between 8 and 128 characters.';
      return sendError(res, 400, message, 'password');
    }
    const normalized = normalizedEmail(email);
    if (!(await consumeVerifiedOtp(normalized, 'reset_password', verificationToken))) {
      return sendError(res, 400, 'Your verification has expired or was already used. Request a new code and verify again.', 'verificationToken');
    }
    const user = await User.findOneAndUpdate(
      { email: normalized, isActive: true, isDeleted: { $ne: true } },
      {
        passwordHash: await hashPassword(password),
        passwordMode,
        passwordDigitLength: passwordDigitLength(password, passwordMode),
      },
      { new: true, runValidators: true }
    );
    if (!user) return sendError(res, 400, 'No active account could be found for this email address.', 'email');
    issueSession(res, user);
    return res.json({ success: true, message: 'Password updated.', user: userResponse(user) });
  } catch (error) {
    return next(error);
  }
};

const updateProfile = async (req, res, next) => {
  const deadline = createMutationDeadline();
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const contactPhone = typeof req.body?.contactPhone === 'string' ? req.body.contactPhone.trim() : '';
    if (!name || name.length > 80 || contactPhone.length > 16) {
      return sendError(res, 400, 'Enter a name up to 80 characters and a phone number up to 16 characters.');
    }
    const user = await runMutationQuery(User.findByIdAndUpdate(
      req.user._id,
      { $set: { name, contactPhone } },
      { new: true, runValidators: true }
    ), deadline);
    if (!user || !user.isActive || user.isDeleted) return sendError(res, 404, 'Account not found.');
    const profile = userResponse(user);
    res.json({ success: true, committed: true, message: 'Profile updated.', user: profile });
    publishUserSyncEvent(req.user._id, {
      entity: 'profile',
      operation: 'updated',
      originClientId: req.get?.('x-client-id'),
      payload: { profile },
    });
  } catch (error) {
    if (error instanceof MutationTimeoutError || error.code === 'MUTATION_TIMEOUT') {
      return sendError(res, 503, error.message);
    }
    return next(error);
  }
};

const sendEmailChangeOtp = async (req, res, next) => {
  try {
    const { email } = req.body || {};
    if (!isEmail(email)) return sendError(res, 400, 'Enter a valid new email address.');
    const normalized = normalizedEmail(email);
    if (normalized === normalizedEmail(req.user.email || '')) {
      return sendError(res, 400, 'That is already your sign-in email.');
    }
    if (await User.exists({ email: normalized })) {
      return sendError(res, 409, 'An account already exists for that email.');
    }
    await issueOtp(normalized, 'change_email', buildTrackerOtpEmail, 'PaisaFlow');
    return res.json({ success: true, message: 'Email change code sent. It expires in 5 minutes.' });
  } catch (error) {
    return next(error);
  }
};

const verifyEmailChangeOtp = async (req, res, next) => {
  try {
    const { email, otp } = req.body || {};
    if (!isEmail(email) || !new RegExp(`^\\d{${OTP_DIGIT_COUNT}}$`).test(String(otp || ''))) {
      return sendError(res, 400, `Enter a valid new email and ${OTP_DIGIT_COUNT}-digit verification code.`);
    }
    const normalized = normalizedEmail(email);
    if (await User.exists({ email: normalized })) {
      return sendError(res, 409, 'An account already exists for that email.');
    }
    const verificationToken = await verifyOtp(normalized, 'change_email', otp);
    if (!verificationToken) return sendError(res, 400, 'Verification code is invalid or expired.');
    return res.json({ success: true, message: 'New email verified.', verificationToken });
  } catch (error) {
    return next(error);
  }
};

const changeEmail = async (req, res, next) => {
  try {
    const { email, verificationToken } = req.body || {};
    if (!isEmail(email)) return sendError(res, 400, 'Enter a valid new email address.');
    const normalized = normalizedEmail(email);
    if (!(await consumeVerifiedOtp(normalized, 'change_email', verificationToken))) {
      return sendError(res, 400, 'Verify the new email before changing your sign-in address.');
    }
    const user = await User.findByIdAndUpdate(
      req.user._id,
      { $set: { email: normalized } },
      { new: true, runValidators: true }
    );
    if (!user || !user.isActive || user.isDeleted) return sendError(res, 404, 'Account not found.');
    return res.json({ success: true, message: 'Sign-in email updated.', user: userResponse(user) });
  } catch (error) {
    if (error.code === 11000) return sendError(res, 409, 'An account already exists for that email.');
    return next(error);
  }
};

module.exports = {
  login,
  sendOtp,
  verifyEmailOtp,
  register,
  resetPassword,
  updateProfile,
  sendEmailChangeOtp,
  verifyEmailChangeOtp,
  changeEmail,
  me,
  getSession,
  refreshSession,
  logout,
  buildTrackerOtpEmail,
};
