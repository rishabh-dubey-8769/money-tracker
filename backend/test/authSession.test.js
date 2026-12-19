const test = require('node:test');
const assert = require('node:assert/strict');
const User = require('../models/user');
const { getSession, refreshSession } = require('../controllers/authController');
const { generateToken, generateRefreshToken } = require('../utils/generateToken');

const createResponse = () => ({
  statusCode: 200,
  cookies: [],
  clearedCookies: [],
  status(code) {
    this.statusCode = code;
    return this;
  },
  cookie(...args) {
    this.cookies.push(args);
    return this;
  },
  clearCookie(...args) {
    this.clearedCookies.push(args);
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

test('valid refresh cookie restores both persistent session cookies', async () => {
  const originalSecret = process.env.JWT_SECRET;
  const originalFindById = User.findById;
  process.env.JWT_SECRET = 'tracker-refresh-test-secret';
  User.findById = async () => ({
    id: 'user-123',
    _id: 'user-123',
    isActive: true,
    isDeleted: false,
  });
  try {
    const response = createResponse();
    await refreshSession({
      cookies: { refreshToken: generateRefreshToken('user-123') },
    }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.success, true);
    assert.deepEqual(response.cookies.map(([name]) => name), ['token', 'refreshToken']);
  } finally {
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
    User.findById = originalFindById;
  }
});

test('invalid refresh cookie is explicitly rejected and both cookies are cleared', async () => {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'tracker-refresh-test-secret';
  try {
    const response = createResponse();
    await refreshSession({ cookies: { refreshToken: 'invalid' } }, response);
    assert.equal(response.statusCode, 401);
    assert.equal(response.body.code, 'SESSION_INVALID');
    assert.deepEqual(response.clearedCookies.map(([name]) => name), ['token', 'refreshToken']);
  } finally {
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  }
});

test('getSession returns unauthenticated 200 and clears stale cookies without 401 noise', async () => {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'tracker-refresh-test-secret';
  try {
    const response = createResponse();
    await getSession({ cookies: { token: 'expired', refreshToken: 'invalid' } }, response, (err) => { throw err; });
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.success, true);
    assert.equal(response.body.authenticated, false);
    assert.equal(response.body.code, 'SESSION_INVALID');
    assert.equal(response.body.user, null);
    assert.deepEqual(response.clearedCookies.map(([name]) => name), ['token', 'refreshToken']);
  } finally {
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  }
});

test('getSession silently refreshes expired access cookie using valid refresh cookie', async () => {
  const originalSecret = process.env.JWT_SECRET;
  const originalFindById = User.findById;
  process.env.JWT_SECRET = 'tracker-refresh-test-secret';
  User.findById = async () => ({
    id: 'user-123',
    _id: 'user-123',
    name: 'Session Owner',
    email: 'owner@example.com',
    role: 'user',
    isActive: true,
    isDeleted: false,
  });
  try {
    const response = createResponse();
    await getSession({
      cookies: { token: 'invalid-access', refreshToken: generateRefreshToken('user-123') },
    }, response, (err) => { throw err; });
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.authenticated, true);
    assert.equal(response.body.user.email, 'owner@example.com');
    assert.deepEqual(response.cookies.map(([name]) => name), ['token', 'refreshToken']);
  } finally {
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
    User.findById = originalFindById;
  }
});

test('getSession returns authenticated user for valid access cookie', async () => {
  const originalSecret = process.env.JWT_SECRET;
  const originalFindById = User.findById;
  process.env.JWT_SECRET = 'tracker-refresh-test-secret';
  User.findById = async () => ({
    id: 'user-123',
    _id: 'user-123',
    name: 'Session Owner',
    email: 'owner@example.com',
    role: 'user',
    isActive: true,
    isDeleted: false,
  });
  try {
    const response = createResponse();
    await getSession({
      cookies: { token: generateToken('user-123') },
    }, response, (err) => { throw err; });
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.authenticated, true);
    assert.equal(response.body.user.email, 'owner@example.com');
    assert.equal(response.cookies.length, 0);
  } finally {
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
    User.findById = originalFindById;
  }
});
