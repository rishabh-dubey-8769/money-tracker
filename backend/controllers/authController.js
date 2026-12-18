const User = require('../models/user');
const { generateToken, cookieOptions } = require('../utils/generateToken');
const { hashPassword, verifyPassword } = require('../utils/password');

const serializeAuthenticatedUser = (user) => {
  const serialized = typeof user?.toJSON === 'function' ? user.toJSON() : user;
  return {
    id: String(user?._id || user?.id),
    name: serialized.name,
    email: serialized.email,
    phone: serialized.contactPhone || '',
    contactPhone: serialized.contactPhone || '',
    role: serialized.role,
  };
};

const issueSession = (res, user) => {
  res.cookie('token', generateToken(user.id || user._id), cookieOptions());
};

const loginUser = async (req, res, next) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = req.body?.password;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== 'string' || !password) {
      return res.status(400).json({ success: false, message: 'Enter a valid email address and password.' });
    }

    const user = await User.findOne({ email }).select('+passwordHash');
    const verification = user && await verifyPassword(password, user.passwordHash);
    if (!verification?.matches) {
      return res.status(401).json({ success: false, message: 'Invalid email or password.' });
    }
    if (verification.needsRehash) {
      user.passwordHash = await hashPassword(password);
      await user.save();
    }

    issueSession(res, user);
    return res.json({
      success: true,
      message: user.isActive ? 'Signed in successfully.' : 'Your account is currently restricted.',
      user: serializeAuthenticatedUser(user),
    });
  } catch (error) {
    return next(error);
  }
};

const me = (req, res) => res.json({ success: true, user: serializeAuthenticatedUser(req.user) });

const logout = (_req, res) => {
  res.clearCookie('token', { ...cookieOptions(), maxAge: undefined });
  res.json({ success: true, message: 'Signed out.' });
};

module.exports = { loginUser, me, logout };
