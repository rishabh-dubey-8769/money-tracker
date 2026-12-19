const test = require('node:test');
const assert = require('node:assert/strict');
const Transaction = require('../models/transaction');
const {
  isValidDate,
  listTransactions,
  normalizePhone,
  parsePaise,
  settleTransaction,
} = require('../controllers/transactionController');

test('money amounts convert to exact paise and reject invalid precision', () => {
  assert.equal(parsePaise('0.01'), 1);
  assert.equal(parsePaise('1234.50'), 123450);
  assert.equal(parsePaise('100'), 10000);
  assert.equal(parsePaise('0'), null);
  assert.equal(parsePaise('-1'), null);
  assert.equal(parsePaise('1.234'), null);
  assert.equal(parsePaise('not money'), null);
});

test('Indian mobile variants normalize to one ten-digit phone key', () => {
  assert.equal(normalizePhone('+91 98765-43210'), '9876543210');
  assert.equal(normalizePhone('09876543210'), '9876543210');
  assert.equal(normalizePhone('98765 43210'), '9876543210');
});

test('transaction dates reject impossible calendar dates', () => {
  assert.equal(isValidDate('2024-02-29'), true);
  assert.equal(isValidDate('2025-02-29'), false);
  assert.equal(isValidDate('2025-13-01'), false);
  assert.equal(isValidDate('2025-04-31'), false);
});

test('transaction listing applies payment mode and stable case-insensitive name cursors', async () => {
  const originals = {
    find: Transaction.find,
    aggregate: Transaction.aggregate,
    countDocuments: Transaction.countDocuments,
  };
  const cursorId = '507f1f77bcf86cd799439011';
  const cursor = Buffer.from(JSON.stringify({ name: 'Alice', id: cursorId })).toString('base64url');
  let filter;
  let sort;
  let collation;
  Transaction.find = (query) => {
    filter = query;
    return {
      sort(value) { sort = value; return this; },
      collation(value) { collation = value; return this; },
      limit() { return this; },
      lean: async () => [],
    };
  };
  Transaction.aggregate = async () => [];
  Transaction.countDocuments = async () => 0;
  const response = {
    statusCode: 200,
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; },
  };
  try {
    await listTransactions({
      user: { _id: cursorId },
      query: { paymentMode: 'Cash', status: 'pending', sort: 'name_asc', cursor },
    }, response, (error) => { throw error; });
  } finally {
    Transaction.find = originals.find;
    Transaction.aggregate = originals.aggregate;
    Transaction.countDocuments = originals.countDocuments;
  }
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.success, true);
  assert.equal(filter.paymentMode, 'Cash');
  assert.equal(filter.status, 'pending');
  assert.deepEqual(sort, { name: 1, _id: 1 });
  assert.deepEqual(collation, { locale: 'en', strength: 2 });
  assert.deepEqual(filter.$and[0].$or, [
    { name: { $gt: 'Alice' } },
    { name: 'Alice', _id: { $gt: cursorId } },
  ]);
});

test('settled transaction filter includes completed income records', async () => {
  const originals = {
    find: Transaction.find,
    aggregate: Transaction.aggregate,
    countDocuments: Transaction.countDocuments,
  };
  let filter;
  Transaction.find = (query) => {
    filter = query;
    return {
      sort() { return this; },
      limit() { return this; },
      lean: async () => [],
    };
  };
  Transaction.aggregate = async () => [];
  Transaction.countDocuments = async () => 0;
  const response = {
    statusCode: 200,
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; },
  };
  try {
    await listTransactions({ user: { _id: '507f1f77bcf86cd799439011' }, query: { status: 'settled' } }, response, (error) => { throw error; });
    assert.deepEqual(filter.status, { $in: ['settled', 'completed'] });
  } finally {
    Transaction.find = originals.find;
    Transaction.aggregate = originals.aggregate;
    Transaction.countDocuments = originals.countDocuments;
  }
});

test('a repeated settlement idempotency key returns the committed record without applying it twice', async () => {
  const originalFindOne = Transaction.findOne;
  const originalFindOneAndUpdate = Transaction.findOneAndUpdate;
  const id = '507f1f77bcf86cd799439011';
  const idempotencyKey = 'settlement-retry-key-123456';
  const item = {
    _id: id,
    idempotencyKey: 'transaction-create-key-123456',
    type: 'collect',
    name: 'Customer',
    phone: '',
    amountPaise: 10000,
    remainingPaise: 5000,
    paymentMode: 'Cash',
    category: 'Loan',
    date: '2026-12-19',
    time: '',
    dueDate: '',
    status: 'pending',
    remindMe: false,
    note: '',
    settlements: [{
      idempotencyKey,
      amountPaise: 5000,
      date: '2026-12-19',
      paymentMode: 'UPI',
      note: '',
    }],
    deletedAt: null,
    expiresAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  let updateAttempted = false;
  Transaction.findOne = async () => item;
  Transaction.findOneAndUpdate = async () => {
    updateAttempted = true;
    throw new Error('Duplicate settlement must not be applied.');
  };
  try {
    const response = {
      statusCode: 200,
      status(value) { this.statusCode = value; return this; },
      json(value) { this.body = value; return this; },
    };
    await settleTransaction({
      params: { id },
      user: { _id: 'account-id' },
      body: { amount: 50, date: '2026-12-19', paymentMode: 'UPI', idempotencyKey },
    }, response, (error) => { throw error; });
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.committed, true);
    assert.equal(response.body.duplicate, true);
    assert.equal(response.body.record.remainingAmount, 50);
    assert.equal(updateAttempted, false);
  } finally {
    Transaction.findOne = originalFindOne;
    Transaction.findOneAndUpdate = originalFindOneAndUpdate;
  }
});
