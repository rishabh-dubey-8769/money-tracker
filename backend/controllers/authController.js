const jwt = require('jsonwebtoken');
const User = require('../models/user');
const { generateToken, generateRefreshToken, cookieOptions, refreshCookieOptions } = require('../utils/generateToken');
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
    passwordMode: user?.passwordMode || 'alphanumeric',
    passwordDigitLength: user?.passwordMode === 'numeric'
      ? Number(user?.passwordDigitLength || 0) || null
      : null,
  };
};

const issueSession = (res, user) => {
  const userId = user.id || user._id;
  res.cookie('token', generateToken(userId), cookieOptions());
  res.cookie('refreshToken', generateRefreshToken(userId), refreshCookieOptions());
};

const loginUser = async (req, res, next) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = req.body?.password;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== 'string' || !password) {
      return res.status(400).json({ success: false, message: 'Enter a valid email address and password.' });
    }

    const user = await User.findOne({ email }).select('+passwordHash');
    const numericPasswordValid = user?.passwordMode !== 'numeric' || /^\d{6}$/.test(password);
    const verification = user && numericPasswordValid
      ? await verifyPassword(password, user.passwordHash)
      : null;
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

const clearAuthCookies = (res) => {
  res.clearCookie('token', { ...cookieOptions(), maxAge: undefined });
  res.clearCookie('refreshToken', { ...refreshCookieOptions(), maxAge: undefined });
};

const verifyActiveUserFromToken = async (token, expectedUse) => {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    if (expectedUse === 'refresh' && payload.tokenUse !== 'refresh') return null;
    if (expectedUse === 'access' && payload.tokenUse === 'refresh') return null;
    if (!payload.sub) return null;
    const user = await User.findById(payload.sub);
    if (!user || !user.isActive || user.isDeleted) return null;
    return user;
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') return null;
    throw error;
  }
};

const getSession = async (req, res, next) => {
  try {
    const accessToken = req.cookies?.token;
    const refreshToken = req.cookies?.refreshToken;
    const accessUser = await verifyActiveUserFromToken(accessToken, 'access');
    if (accessUser) {
      return res.json({ success: true, authenticated: true, user: serializeAuthenticatedUser(accessUser) });
    }
    const refreshUser = await verifyActiveUserFromToken(refreshToken, 'refresh');
    if (refreshUser) {
      issueSession(res, refreshUser);
      return res.json({ success: true, authenticated: true, user: serializeAuthenticatedUser(refreshUser) });
    }
    if (accessToken || refreshToken) clearAuthCookies(res);
    return res.json({ success: true, authenticated: false, code: 'SESSION_INVALID', user: null });
  } catch (error) {
    return next(error);
  }
};

const refreshSession = async (req, res) => {
  const refreshToken = req.cookies?.refreshToken;
  if (!refreshToken) {
    return res.status(401).json({ success: false, code: 'SESSION_INVALID', message: 'Your session has expired. Sign in again.' });
  }
  try {
    const payload = jwt.verify(refreshToken, process.env.JWT_SECRET);
    if (payload.tokenUse !== 'refresh' || !payload.sub) throw new Error('Invalid refresh token.');
    const user = await User.findById(payload.sub);
    if (!user || !user.isActive || user.isDeleted) {
      throw new Error('Session is no longer valid.');
    }
    issueSession(res, user);
    return res.json({ success: true });
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError' || error.message === 'Invalid refresh token.' || error.message === 'Session is no longer valid.') {
      clearAuthCookies(res);
      return res.status(401).json({ success: false, code: 'SESSION_INVALID', message: 'Your session has expired. Sign in again.' });
    }
    throw error;
  }
};

const logout = (_req, res) => {
  clearAuthCookies(res);
  res.json({ success: true, message: 'Signed out.' });
};

module.exports = { loginUser, me, getSession, refreshSession, logout };
