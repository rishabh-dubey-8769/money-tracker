const jwt = require('jsonwebtoken');

const generateToken = (userId) =>
  jwt.sign({ sub: userId }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '7d' });

const generateRefreshToken = (userId) =>
  jwt.sign({ sub: userId, tokenUse: 'refresh' }, process.env.JWT_SECRET, { expiresIn: '30d' });

const cookieOptions = () => {
  const configuredSameSite = process.env.COOKIE_SAME_SITE?.toLowerCase();
  const sameSite = configuredSameSite || (process.env.NODE_ENV === 'production' ? 'none' : 'lax');
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production' || sameSite === 'none',
    sameSite,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  };
};

const refreshCookieOptions = () => ({
  ...cookieOptions(),
  maxAge: 30 * 24 * 60 * 60 * 1000,
});

module.exports = { generateToken, generateRefreshToken, cookieOptions, refreshCookieOptions };
