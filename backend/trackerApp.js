const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const rateLimit = require('./utils/rateLimit');
const {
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
} = require('./controllers/trackerAuthController');
const { protect } = require('./middleware/authMiddleware');
const transactionRoutes = require('./routes/transactionRoutes');
const { errorHandler, notFound } = require('./middleware/errorHandler');

const app = express();
const allowedOrigins = (process.env.FRONTEND_URL || 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.disable('x-powered-by');
app.use(helmet());
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error('Origin is not allowed by CORS'));
  },
  credentials: true,
}));
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());
app.use((req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) || !req.cookies.token) return next();
  const origin = req.get('origin');
  if (!origin || !allowedOrigins.includes(origin)) {
    return res.status(403).json({ success: false, message: 'Request origin could not be verified.' });
  }
  return next();
});

app.get('/api/health', (_req, res) => res.json({ success: true, status: 'ok' }));
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
});
const authFlowLimiter = (message) => rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler(req, res) {
    const resetTime = req.rateLimit?.resetTime;
    const retryAfter = resetTime
      ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
      : 15 * 60;
    res.setHeader('Retry-After', String(retryAfter));
    return res.status(429).json({
      success: false,
      code: 'RATE_LIMITED',
      message: `${message} Try again in ${Math.ceil(retryAfter / 60)} minute(s).`,
    });
  },
});
const otpSendLimiter = authFlowLimiter('Too many verification code requests.');
const otpVerifyLimiter = authFlowLimiter('Too many verification code attempts.');
const registerLimiter = authFlowLimiter('Too many account creation attempts.');
const passwordResetLimiter = authFlowLimiter('Too many password reset attempts.');
const emailChangeLimiter = authFlowLimiter('Too many email change attempts.');
app.post('/api/auth/login', loginLimiter, login);
app.post('/api/auth/send-otp', otpSendLimiter, sendOtp);
app.post('/api/auth/verify-otp', otpVerifyLimiter, verifyEmailOtp);
app.post('/api/auth/register', registerLimiter, register);
app.post('/api/auth/reset-password', passwordResetLimiter, resetPassword);
app.patch('/api/auth/profile', protect, updateProfile);
app.post('/api/auth/change-email/send-otp', emailChangeLimiter, protect, sendEmailChangeOtp);
app.post('/api/auth/change-email/verify-otp', emailChangeLimiter, protect, verifyEmailChangeOtp);
app.post('/api/auth/change-email', emailChangeLimiter, protect, changeEmail);
app.get('/api/auth/me', protect, me);
app.get('/api/auth/session', getSession);
app.post('/api/auth/refresh', refreshSession);
app.post('/api/auth/logout', logout);
app.use('/api/transactions', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
}), transactionRoutes);
app.use(notFound);
app.use(errorHandler);

module.exports = app;
