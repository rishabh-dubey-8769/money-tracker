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
const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
});
app.post('/api/auth/login', loginLimiter, login);
app.post('/api/auth/send-otp', otpLimiter, sendOtp);
app.post('/api/auth/verify-otp', otpLimiter, verifyEmailOtp);
app.post('/api/auth/register', otpLimiter, register);
app.post('/api/auth/reset-password', otpLimiter, resetPassword);
app.patch('/api/auth/profile', protect, updateProfile);
app.post('/api/auth/change-email/send-otp', otpLimiter, protect, sendEmailChangeOtp);
app.post('/api/auth/change-email/verify-otp', otpLimiter, protect, verifyEmailChangeOtp);
app.post('/api/auth/change-email', otpLimiter, protect, changeEmail);
app.get('/api/auth/me', protect, me);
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
