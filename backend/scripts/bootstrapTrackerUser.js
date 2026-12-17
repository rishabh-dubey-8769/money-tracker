const User = require('../models/user');
const { hashPassword } = require('../utils/password');

const bootstrapTrackerUser = async () => {
  const email = String(process.env.TRACKER_LOGIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.TRACKER_LOGIN_PASSWORD || '';
  if (!email && !password) return;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 12) {
    throw new Error('TRACKER_LOGIN_EMAIL must be valid and TRACKER_LOGIN_PASSWORD must be at least 12 characters.');
  }
  const exists = await User.exists({ email });
  if (exists) return;
  await User.create({
    name: 'Personal Tracker',
    email,
    passwordHash: await hashPassword(password),
    role: 'user',
  });
};

module.exports = bootstrapTrackerUser;
