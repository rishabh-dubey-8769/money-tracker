const test = require('node:test');
const assert = require('node:assert/strict');
const User = require('../models/user');
const Otp = require('../models/otp');
const {
  buildTrackerOtpEmail,
  login,
  sendOtp,
  verifyEmailOtp,
  register,
  resetPassword,
  updateProfile,
  changeEmail,
} = require('../controllers/trackerAuthController');
const { loginUser } = require('../controllers/authController');
const { hashPassword } = require('../utils/password');
const {
  listTrash,
  permanentlyDeleteTransaction,
} = require('../controllers/transactionController');
const Transaction = require('../models/transaction');

const createResponse = () => ({
  statusCode: 200,
  cookies: [],
  status(code) {
    this.statusCode = code;
    return this;
  },
  cookie(...args) {
    this.cookies.push(args);
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

test('tracker OTP email identifies PaisaFlow and includes the short-lived code guidance', () => {
  const message = buildTrackerOtpEmail({ code: '123456', purpose: 'reset_password' });
  assert.match(message.subject, /PaisaFlow/);
  assert.match(message.text, /123456/);
  assert.match(message.text, /5 minutes/);
  assert.match(message.html, /PaisaFlow/i);
});

test('tracker sign-in rejects mobile-number authentication', async () => {
  const response = createResponse();
  await login({ body: { phone: '+14155550123', password: 'anything' } }, response, (error) => { throw error; });
  assert.equal(response.statusCode, 400);
});

test('authenticated password login returns password mode metadata without a public lookup', async () => {
  const originals = {
    jwtSecret: process.env.JWT_SECRET,
    userFindOne: User.findOne,
  };
  process.env.JWT_SECRET = 'tracker-auth-test-secret';
  const password = '012345';
  const user = new User({
    name: 'Numeric Owner',
    email: 'numeric@example.com',
    passwordHash: await hashPassword(password),
    passwordMode: 'numeric',
    passwordDigitLength: password.length,
    role: 'user',
  });
  User.findOne = () => ({ select: async () => user });
  try {
    const response = createResponse();
    await loginUser({ body: { email: user.email, password } }, response, (error) => { throw error; });
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.user.passwordMode, 'numeric');
    assert.equal(response.body.user.passwordDigitLength, password.length);
    assert.equal(Object.hasOwn(response.body.user, 'passwordHash'), false);

    const invalidLengthResponse = createResponse();
    await loginUser({ body: { email: user.email, password: `${password}78` } }, invalidLengthResponse, (error) => { throw error; });
    assert.equal(invalidLengthResponse.statusCode, 401);
  } finally {
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
    User.findOne = originals.userFindOne;
  }
});

test('tracker signup creates an email-only personal account after verified OTP', async () => {
  const originals = {
    jwtSecret: process.env.JWT_SECRET,
    userExists: User.exists,
    userCreate: User.create,
    otpFindOneAndDelete: Otp.findOneAndDelete,
  };
  let created;
  let consumed;
  process.env.JWT_SECRET = 'tracker-auth-test-secret';
  User.exists = async () => false;
  User.create = async (attributes) => {
    created = attributes;
    return new User(attributes);
  };
  Otp.findOneAndDelete = async (filter) => {
    consumed = filter;
    return { id: 'verified-otp' };
  };
  try {
    const response = createResponse();
    await register({
      body: {
        name: '  Test Owner ',
        email: 'Test@Example.com',
        password: 'secure-password',
        verificationToken: 'a'.repeat(64),
      },
    }, response, (error) => { throw error; });

    assert.equal(response.statusCode, 201);
    assert.equal(created.name, 'Test Owner');
    assert.equal(created.email, 'test@example.com');
    assert.equal(created.role, 'user');
    assert.equal(created.contactPhone, undefined);
    assert.equal(consumed.contact, 'test@example.com');
    assert.equal(consumed.purpose, 'register');
    assert.equal(response.cookies.length, 2);
    assert.equal(response.body.user.email, 'test@example.com');
    assert.equal(Object.hasOwn(response.body.user, 'passwordHash'), false);
  } finally {
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
    User.exists = originals.userExists;
    User.create = originals.userCreate;
    Otp.findOneAndDelete = originals.otpFindOneAndDelete;
  }
});

test('tracker signup stores numeric mode and the fixed six-digit length', async () => {
  const originals = {
    jwtSecret: process.env.JWT_SECRET,
    userExists: User.exists,
    userCreate: User.create,
    otpFindOneAndDelete: Otp.findOneAndDelete,
  };
  let created;
  process.env.JWT_SECRET = 'tracker-auth-test-secret';
  User.exists = async () => false;
  User.create = async (attributes) => {
    created = attributes;
    return new User(attributes);
  };
  Otp.findOneAndDelete = async () => ({ id: 'verified-otp' });
  try {
    const response = createResponse();
    const password = '012345';
    await register({
      body: {
        name: 'Numeric Owner',
        email: 'numeric@example.com',
        password,
        passwordMode: 'numeric',
        verificationToken: 'e'.repeat(64),
      },
    }, response, (error) => { throw error; });

    assert.equal(response.statusCode, 201);
    assert.equal(created.passwordMode, 'numeric');
    assert.equal(created.passwordDigitLength, password.length);
    assert.notEqual(created.passwordHash, password);
    assert.equal((await require('../utils/password').verifyPassword(password, created.passwordHash)).matches, true);
    assert.equal(response.body.user.passwordMode, 'numeric');
    assert.equal(response.body.user.passwordDigitLength, password.length);
  } finally {
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
    User.exists = originals.userExists;
    User.create = originals.userCreate;
    Otp.findOneAndDelete = originals.otpFindOneAndDelete;
  }
});

test('tracker signup rejects numeric passwords unless they contain exactly six digits', async () => {
  const originals = {
    userExists: User.exists,
    userCreate: User.create,
    otpFindOneAndDelete: Otp.findOneAndDelete,
  };
  let createCalled = false;
  let otpConsumed = false;
  User.exists = async () => false;
  User.create = async () => { createCalled = true; };
  Otp.findOneAndDelete = async () => { otpConsumed = true; return { id: 'verified-otp' }; };
  try {
    for (const password of ['12345', '1234567', '12a456']) {
      const response = createResponse();
      await register({
        body: {
          name: 'Numeric Owner',
          email: 'numeric@example.com',
          password,
          passwordMode: 'numeric',
          verificationToken: 'f'.repeat(64),
        },
      }, response, (error) => { throw error; });
      assert.equal(response.statusCode, 400);
    }
    assert.equal(createCalled, false);
    assert.equal(otpConsumed, false);
  } finally {
    User.exists = originals.userExists;
    User.create = originals.userCreate;
    Otp.findOneAndDelete = originals.otpFindOneAndDelete;
  }
});

test('tracker signup only reports an existing account after the email OTP is verified', async () => {
  const originals = {
    userFindOne: User.findOne,
    otpFindOne: Otp.findOne,
    otpFindOneAndUpdate: Otp.findOneAndUpdate,
    otpFindOneAndDelete: Otp.findOneAndDelete,
    fetch: global.fetch,
    otpSecret: process.env.OTP_SECRET,
    brevoApiKey: process.env.BREVO_API_KEY,
    emailFrom: process.env.EMAIL_FROM,
  };
  let otpRecord;
  let emailPayload;
  process.env.OTP_SECRET = 'tracker-auth-existing-account-test-secret';
  process.env.BREVO_API_KEY = 'test-brevo-key';
  process.env.EMAIL_FROM = 'verified@example.com';
  User.findOne = async () => ({ email: 'known@example.com', isActive: true });
  Otp.findOne = async () => otpRecord || null;
  Otp.findOneAndUpdate = async (_filter, update) => {
    otpRecord = {
      ...otpRecord,
      _id: 'otp-id',
      contact: 'known@example.com',
      purpose: 'register',
      ...update.$set,
    };
    return otpRecord;
  };
  Otp.findOneAndDelete = async () => otpRecord;
  global.fetch = async (_url, options) => {
    emailPayload = JSON.parse(options.body);
    return { ok: true, status: 201 };
  };

  try {
    const sendResponse = createResponse();
    await sendOtp({ body: { email: 'Known@Example.com', purpose: 'register' } }, sendResponse, (error) => { throw error; });
    assert.equal(sendResponse.statusCode, 200);
    assert.equal(sendResponse.body.success, true);
    assert.equal(emailPayload.sender.name, 'PaisaFlow');

    const code = emailPayload.textContent.match(/\b\d{6}\b/)[0];
    const verifyResponse = createResponse();
    await verifyEmailOtp({
      body: { email: 'known@example.com', purpose: 'register', otp: code },
    }, verifyResponse, (error) => { throw error; });
    assert.equal(verifyResponse.statusCode, 409);
    assert.match(verifyResponse.body.message, /database connected to PaisaFlow/);
    assert.match(verifyResponse.body.message, /failed OTP delivery does not create an account/);
  } finally {
    User.findOne = originals.userFindOne;
    Otp.findOne = originals.otpFindOne;
    Otp.findOneAndUpdate = originals.otpFindOneAndUpdate;
    Otp.findOneAndDelete = originals.otpFindOneAndDelete;
    global.fetch = originals.fetch;
    if (originals.otpSecret === undefined) delete process.env.OTP_SECRET;
    else process.env.OTP_SECRET = originals.otpSecret;
    if (originals.brevoApiKey === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = originals.brevoApiKey;
    if (originals.emailFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = originals.emailFrom;
  }
});

test('tracker signup cannot create a user without a consumed verified OTP', async () => {
  const originals = {
    userExists: User.exists,
    userCreate: User.create,
    otpFindOneAndDelete: Otp.findOneAndDelete,
  };
  let createCalled = false;
  User.exists = async () => false;
  User.create = async () => {
    createCalled = true;
    throw new Error('Unverified signup must not create an account.');
  };
  Otp.findOneAndDelete = async () => null;
  try {
    const response = createResponse();
    await register({
      body: {
        name: 'Test',
        email: 'new@example.com',
        password: 'secure-password',
        verificationToken: 'd'.repeat(64),
      },
    }, response, (error) => { throw error; });
    assert.equal(response.statusCode, 400);
    assert.equal(createCalled, false);
  } finally {
    User.exists = originals.userExists;
    User.create = originals.userCreate;
    Otp.findOneAndDelete = originals.otpFindOneAndDelete;
  }
});

test('tracker password reset consumes a verified email OTP before updating the password', async () => {
  const originals = {
    jwtSecret: process.env.JWT_SECRET,
    userFindOneAndUpdate: User.findOneAndUpdate,
    otpFindOneAndDelete: Otp.findOneAndDelete,
  };
  let updated;
  let consumed;
  process.env.JWT_SECRET = 'tracker-auth-test-secret';
  User.findOneAndUpdate = async (filter, update) => {
    updated = { filter, update };
    return new User({ name: 'Test Owner', email: filter.email, role: 'user', passwordHash: update.passwordHash });
  };
  Otp.findOneAndDelete = async (filter) => {
    consumed = filter;
    return { id: 'verified-otp' };
  };
  try {
    const response = createResponse();
    const token = 'b'.repeat(64);
    await resetPassword({
      body: { email: 'Test@Example.com', password: 'a-new-secure-password', verificationToken: token },
    }, response, (error) => { throw error; });

    assert.equal(response.statusCode, 200);
    assert.equal(consumed.contact, 'test@example.com');
    assert.equal(consumed.purpose, 'reset_password');
    assert.notEqual(consumed.verificationTokenHash, token);
    assert.equal(updated.filter.email, 'test@example.com');
    assert.equal(updated.filter.isActive, true);
    assert.notEqual(updated.update.passwordHash, 'a-new-secure-password');
    assert.equal(response.body.user.email, 'test@example.com');
  } finally {
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
    User.findOneAndUpdate = originals.userFindOneAndUpdate;
    Otp.findOneAndDelete = originals.otpFindOneAndDelete;
  }
});

test('tracker password reset stores numeric mode and fixed six-digit length', async () => {
  const originals = {
    jwtSecret: process.env.JWT_SECRET,
    userFindOneAndUpdate: User.findOneAndUpdate,
    otpFindOneAndDelete: Otp.findOneAndDelete,
  };
  let update;
  process.env.JWT_SECRET = 'tracker-auth-test-secret';
  User.findOneAndUpdate = async (filter, changes) => {
    update = { filter, changes };
    return new User({
      name: 'Numeric Owner',
      email: filter.email,
      role: 'user',
      passwordHash: changes.passwordHash,
      passwordMode: changes.passwordMode,
      passwordDigitLength: changes.passwordDigitLength,
    });
  };
  Otp.findOneAndDelete = async () => ({ id: 'verified-otp' });
  try {
    const response = createResponse();
    const password = '123456';
    await resetPassword({
      body: {
        email: 'numeric@example.com',
        password,
        passwordMode: 'numeric',
        verificationToken: 'a'.repeat(64),
      },
    }, response, (error) => { throw error; });
    assert.equal(response.statusCode, 200);
    assert.equal(update.changes.passwordMode, 'numeric');
    assert.equal(update.changes.passwordDigitLength, 6);
    assert.equal(response.body.user.passwordDigitLength, 6);
  } finally {
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
    User.findOneAndUpdate = originals.userFindOneAndUpdate;
    Otp.findOneAndDelete = originals.otpFindOneAndDelete;
  }
});

test('tracker password reset preserves leading zeroes for legacy newPassword payloads', async () => {
  const originals = {
    jwtSecret: process.env.JWT_SECRET,
    userFindOneAndUpdate: User.findOneAndUpdate,
    otpFindOneAndDelete: Otp.findOneAndDelete,
  };
  let update;
  process.env.JWT_SECRET = 'tracker-auth-test-secret';
  User.findOneAndUpdate = async (filter, changes) => {
    update = changes;
    return new User({
      name: 'Leading Zero Owner',
      email: filter.email,
      role: 'user',
      passwordHash: changes.passwordHash,
      passwordMode: changes.passwordMode,
      passwordDigitLength: changes.passwordDigitLength,
    });
  };
  Otp.findOneAndDelete = async () => ({ id: 'verified-otp' });
  try {
    const response = createResponse();
    await resetPassword({
      body: {
        email: 'leading-zero@example.com',
        newPassword: '000001',
        verificationToken: 'c'.repeat(64),
      },
    }, response, (error) => { throw error; });
    assert.equal(response.statusCode, 200);
    assert.equal(update.passwordMode, 'numeric');
    assert.equal(update.passwordDigitLength, 6);
  } finally {
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
    User.findOneAndUpdate = originals.userFindOneAndUpdate;
    Otp.findOneAndDelete = originals.otpFindOneAndDelete;
  }
});

test('tracker password reset rejects numeric passwords unless they contain exactly six digits', async () => {
  const originals = {
    userFindOneAndUpdate: User.findOneAndUpdate,
    otpFindOneAndDelete: Otp.findOneAndDelete,
  };
  let updateAttempted = false;
  let otpConsumed = false;
  User.findOneAndUpdate = async () => { updateAttempted = true; };
  Otp.findOneAndDelete = async () => { otpConsumed = true; return { id: 'verified-otp' }; };
  try {
    for (const password of ['12345', '1234567', '12a456', 123456]) {
      const response = createResponse();
      await resetPassword({
        body: {
          email: 'numeric@example.com',
          password,
          passwordMode: 'numeric',
          verificationToken: 'b'.repeat(64),
        },
      }, response, (error) => { throw error; });
      assert.equal(response.statusCode, 400);
      assert.equal(response.body.field, 'password');
    }
    assert.equal(updateAttempted, false);
    assert.equal(otpConsumed, false);
  } finally {
    User.findOneAndUpdate = originals.userFindOneAndUpdate;
    Otp.findOneAndDelete = originals.otpFindOneAndDelete;
  }
});

test('tracker password reset rejects an unverified email before changing credentials', async () => {
  const originalFindOneAndUpdate = User.findOneAndUpdate;
  const response = createResponse();
  let updateAttempted = false;
  User.findOneAndUpdate = async () => {
    updateAttempted = true;
    throw new Error('Password update must not run.');
  };
  try {
    await resetPassword({
      body: { email: 'user@example.com', password: 'a-new-secure-password' },
    }, response, (error) => { throw error; });
    assert.equal(response.statusCode, 400);
    assert.equal(updateAttempted, false);
  } finally {
    User.findOneAndUpdate = originalFindOneAndUpdate;
  }
});

test('tracker profile updates only the signed-in user name and contact phone', async () => {
  const originalFindByIdAndUpdate = User.findByIdAndUpdate;
  let updateCall;
  User.findByIdAndUpdate = async (...args) => {
    updateCall = args;
    return new User({ name: args[1].$set.name, email: 'user@example.com', contactPhone: args[1].$set.contactPhone });
  };
  try {
    const response = createResponse();
    await updateProfile({
      user: { _id: 'account-id' },
      body: { name: ' New Name ', contactPhone: '+1 415 555 0100', email: 'attacker@example.com' },
    }, response, (error) => { throw error; });
    assert.equal(response.statusCode, 200);
    assert.equal(updateCall[0], 'account-id');
    assert.deepEqual(updateCall[1], { $set: { name: 'New Name', contactPhone: '+1 415 555 0100' } });
    assert.equal(response.body.committed, true);
    assert.equal(response.body.user.name, 'New Name');
    assert.equal(response.body.user.phone, '+1 415 555 0100');
    assert.equal(response.body.user.email, 'user@example.com');
  } finally {
    User.findByIdAndUpdate = originalFindByIdAndUpdate;
  }
});

test('tracker sign-in email changes only after consuming an OTP verified for the new address', async () => {
  const originals = {
    userFindByIdAndUpdate: User.findByIdAndUpdate,
    otpFindOneAndDelete: Otp.findOneAndDelete,
  };
  let userUpdate;
  let otpFilter;
  User.findByIdAndUpdate = async (...args) => {
    userUpdate = args;
    return new User({ name: 'Test Owner', email: args[1].$set.email, role: 'user' });
  };
  Otp.findOneAndDelete = async (filter) => {
    otpFilter = filter;
    return { id: 'verified-otp' };
  };
  try {
    const response = createResponse();
    await changeEmail({
      user: { _id: 'account-id', email: 'old@example.com' },
      body: { email: ' New@Example.com ', verificationToken: 'c'.repeat(64) },
    }, response, (error) => { throw error; });
    assert.equal(response.statusCode, 200);
    assert.equal(otpFilter.contact, 'new@example.com');
    assert.equal(otpFilter.purpose, 'change_email');
    assert.equal(userUpdate[0], 'account-id');
    assert.deepEqual(userUpdate[1], { $set: { email: 'new@example.com' } });
    assert.equal(response.body.user.email, 'new@example.com');
  } finally {
    User.findByIdAndUpdate = originals.userFindByIdAndUpdate;
    Otp.findOneAndDelete = originals.otpFindOneAndDelete;
  }
});

test('tracker trash listing is scoped to the signed-in account and recovery window', async () => {
  const originalFind = Transaction.find;
  const originalCountDocuments = Transaction.countDocuments;
  let query;
  const deletedAt = new Date();
  const row = {
    _id: '507f1f77bcf86cd799439011',
    type: 'income',
    name: 'Deleted income',
    amountPaise: 1200,
    remainingPaise: 1200,
    paymentMode: 'UPI',
    category: 'Other',
    date: '2026-12-17',
    status: 'completed',
    settlements: [],
    deletedAt,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  Transaction.find = (filter) => {
    query = filter;
    return {
      sort() { return this; },
      limit() { return this; },
      lean: async () => [row],
    };
  };
  Transaction.countDocuments = async () => 1;
  try {
    const response = createResponse();
    await listTrash({ user: { _id: 'account-id' }, query: {} }, response, (error) => { throw error; });
    assert.equal(query.userId, 'account-id');
    assert.ok(query.deletedAt.$gt instanceof Date);
    assert.equal(response.body.records[0].name, 'Deleted income');
    assert.equal(response.body.records[0].amount, 12);
  } finally {
    Transaction.find = originalFind;
    Transaction.countDocuments = originalCountDocuments;
  }
});

test('tracker permanent deletion requires an already trashed record owned by the account', async () => {
  const originalFindOneAndDelete = Transaction.findOneAndDelete;
  let query;
  Transaction.findOneAndDelete = async (filter) => {
    query = filter;
    return { _id: filter._id };
  };
  try {
    const response = createResponse();
    await permanentlyDeleteTransaction({
      params: { id: '507f1f77bcf86cd799439011' },
      user: { _id: 'account-id' },
    }, response, (error) => { throw error; });
    assert.equal(query.userId, 'account-id');
    assert.deepEqual(query.deletedAt, { $ne: null });
    assert.deepEqual(response.body, { success: true, committed: true, alreadyDeleted: false });
  } finally {
    Transaction.findOneAndDelete = originalFindOneAndDelete;
  }
});

test('verifyEmailOtp extends verification token expiry window for password reset completion', async () => {
  const originals = {
    userFindOne: User.findOne,
    otpFindOne: Otp.findOne,
    otpFindOneAndUpdate: Otp.findOneAndUpdate,
    otpSecret: process.env.OTP_SECRET,
  };
  process.env.OTP_SECRET = 'tracker-otp-extend-test-secret';
  const crypto = require('crypto');
  const code = '123456';
  const codeHash = crypto.createHmac('sha256', process.env.OTP_SECRET).update(code).digest('hex');
  const soonExpiring = new Date(Date.now() + 10_000);
  let updatedSet;
  User.findOne = async () => ({ email: 'owner@example.com', isActive: true, isDeleted: false });
  Otp.findOne = async () => ({
    _id: 'otp-record-1',
    contact: 'owner@example.com',
    purpose: 'reset_password',
    codeHash,
    attempts: 0,
    expiresAt: soonExpiring,
  });
  Otp.findOneAndUpdate = async (_filter, update) => {
    updatedSet = update.$set;
    return { _id: 'otp-record-1', ...updatedSet };
  };
  try {
    const response = createResponse();
    await verifyEmailOtp({
      body: { email: 'owner@example.com', purpose: 'reset_password', otp: code },
    }, response, (error) => { throw error; });
    assert.equal(response.statusCode, 200);
    assert.ok(response.body.verificationToken);
    assert.ok(updatedSet.expiresAt.getTime() >= Date.now() + 9 * 60_000);
  } finally {
    User.findOne = originals.userFindOne;
    Otp.findOne = originals.otpFindOne;
    Otp.findOneAndUpdate = originals.otpFindOneAndUpdate;
    if (originals.otpSecret === undefined) delete process.env.OTP_SECRET;
    else process.env.OTP_SECRET = originals.otpSecret;
  }
});
