const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/user');

const protect = async (req, res, next) => {
  if (req.user?.isDeleted) {
    return res.status(401).json({ success: false, code: 'ACCOUNT_DELETED', message: 'This account has been permanently deleted.' });
  }
  if (req.user) return next();
  const authorization = req.headers.authorization;
  const token = authorization?.startsWith('Bearer ')
    ? authorization.slice(7)
    : req.cookies.token;

  if (!token) return res.status(401).json({ success: false, message: 'Sign in to continue.' });

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(payload.sub);
    if (!user || !user.isActive || user.isDeleted) {
      return res.status(401).json({ success: false, message: 'Session is no longer valid.' });
    }
    req.user = user;
    return next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      return res.status(401).json({ success: false, message: 'Your session has expired. Sign in again.' });
    }
    return next(error);
  }
};

module.exports = { protect };
