const test = require('node:test');
const assert = require('node:assert/strict');
const Transaction = require('../models/transaction');
const {
  deleteTransaction,
  listTrash,
  restoreTransaction,
} = require('../controllers/transactionController');

const createResponse = () => ({
  statusCode: 200,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

test('transaction trash TTL index permanently purges after 30 days', () => {
  const ttlIndex = Transaction.schema.indexes().find(([keys]) => keys.deletedAt === 1);
  assert.ok(ttlIndex);
  assert.equal(ttlIndex[1].expireAfterSeconds, 30 * 24 * 60 * 60);
});

test('soft delete records both deletion and expiry timestamps', async () => {
  const original = Transaction.findOneAndUpdate;
  let filter;
  let update;
  Transaction.findOneAndUpdate = async (query, values) => {
    filter = query;
    update = values;
    return {
      _id: query._id,
      idempotencyKey: 'transaction-idempotency-key',
      type: 'income',
      amountPaise: 100,
      remainingPaise: 0,
      settlements: [],
      deletedAt: values.deletedAt,
      expiresAt: values.expiresAt,
    };
  };
  try {
    const response = createResponse();
    await deleteTransaction({
      params: { id: '507f1f77bcf86cd799439011' },
      user: { _id: 'account-id' },
    }, response, (error) => { throw error; });
    assert.equal(filter.userId, 'account-id');
    assert.equal(filter.deletedAt, null);
    assert.ok(update.deletedAt instanceof Date);
    assert.equal(update.expiresAt.getTime() - update.deletedAt.getTime(), 30 * 24 * 60 * 60 * 1000);
    assert.equal(response.body.success, true);
    assert.equal(response.body.committed, true);
    assert.equal(new Date(response.body.record.deletedAt).getTime(), update.deletedAt.getTime());
  } finally {
    Transaction.findOneAndUpdate = original;
  }
});

test('restore only allows records inside the recovery window and clears expiry', async () => {
  const original = Transaction.findOneAndUpdate;
  let filter;
  let update;
  Transaction.findOneAndUpdate = async (query, values) => {
    filter = query;
    update = values;
    return { _id: query._id, type: 'income', amountPaise: 100, remainingPaise: 0, settlements: [] };
  };
  try {
    const response = createResponse();
    await restoreTransaction({
      params: { id: '507f1f77bcf86cd799439011' },
      user: { _id: 'account-id' },
    }, response, (error) => { throw error; });
    assert.equal(filter.userId, 'account-id');
    assert.ok(filter.deletedAt.$gt instanceof Date);
    assert.deepEqual(update, { deletedAt: null, expiresAt: null });
    assert.equal(response.body.record.deletedAt, null);
    assert.equal(response.body.record.expiresAt, null);
  } finally {
    Transaction.findOneAndUpdate = original;
  }
});

test('trash listing combines filters, returns pagination cursor, and computes expiry', async () => {
  const originals = {
    find: Transaction.find,
    countDocuments: Transaction.countDocuments,
  };
  const deletedAt = new Date();
  const rows = [
    { _id: '507f1f77bcf86cd799439011', type: 'income', name: 'Sam', phone: '1234567890', note: 'cash bonus', amountPaise: 1200, remainingPaise: 0, paymentMode: 'UPI', category: 'Salary', date: '2026-12-17', status: 'completed', settlements: [], deletedAt, createdAt: new Date(), updatedAt: new Date() },
    { _id: '507f1f77bcf86cd799439012', type: 'income', name: 'Sam 2', phone: '1234567891', note: 'bonus', amountPaise: 600, remainingPaise: 0, paymentMode: 'UPI', category: 'Salary', date: '2026-12-17', status: 'completed', settlements: [], deletedAt, createdAt: new Date(), updatedAt: new Date() },
  ];
  let findFilter;
  let countFilter;
  let sort;
  let limit;
  Transaction.find = (filter) => {
    findFilter = filter;
    return {
      sort(value) { sort = value; return this; },
      limit(value) { limit = value; return this; },
      lean: async () => rows,
    };
  };
  Transaction.countDocuments = async (filter) => { countFilter = filter; return 2; };
  try {
    const response = createResponse();
    await listTrash({
      user: { _id: 'account-id' },
      query: {
        limit: '1',
        type: 'income',
        paymentMode: 'UPI',
        deletedFrom: '2026-12-01',
        deletedTo: '2026-12-31',
        window: 'expiring-soon',
        search: 'Sam.*',
        sort: 'amount-high',
      },
    }, response, (error) => { throw error; });
    assert.equal(findFilter.userId, 'account-id');
    assert.equal(findFilter.type, 'income');
    assert.equal(findFilter.paymentMode, 'UPI');
    assert.equal(findFilter.$or[0].name.$regex, 'Sam\\.\\*');
    assert.equal(findFilter.$and.length, 3);
    assert.equal(countFilter.$and.length, 3);
    assert.deepEqual(sort, { amountPaise: -1, _id: -1 });
    assert.equal(limit, 2);
    assert.equal(response.body.totalCount, 2);
    assert.ok(response.body.nextCursor);
    assert.equal(response.body.records.length, 1);
    assert.equal(new Date(response.body.records[0].expiresAt).getTime() - deletedAt.getTime(), 30 * 24 * 60 * 60 * 1000);
  } finally {
    Transaction.find = originals.find;
    Transaction.countDocuments = originals.countDocuments;
  }
});

test('trash list rejects invalid dates, sort orders, and expired-window values', async () => {
  const invalidCases = [
    { deletedFrom: 'yesterday' },
    { sort: 'random' },
    { window: 'expired' },
  ];
  for (const query of invalidCases) {
    const response = createResponse();
    await listTrash({ user: { _id: 'account-id' }, query }, response, (error) => { throw error; });
    assert.equal(response.statusCode, 400);
    assert.equal(response.body.success, false);
  }
});
