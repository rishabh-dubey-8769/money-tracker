const mongoose = require('mongoose');
const Transaction = require('../models/transaction');
const { publishUserSyncEvent, streamUserSync } = require('../utils/transactionSync');
const { MutationTimeoutError, createMutationDeadline, runMutationQuery } = require('../utils/mutationDeadline');

const TYPES = new Set(['income', 'expenditure', 'collect', 'pay']);
const MODES = new Set(['UPI', 'Cash', 'Cheque']);
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const isValidDate = (value) => {
  if (typeof value !== 'string' || !datePattern.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const parsePaise = (value) => {
  const raw = String(value ?? '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ''] = raw.split('.');
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(paise) && paise > 0 ? paise : null;
};
const normalizePhone = (value = '') => {
  const digits = String(value).replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
};
const serialize = (item) => ({
  id: String(item._id),
  idempotencyKey: item.idempotencyKey,
  type: item.type,
  name: item.name,
  phone: item.phone,
  amount: item.amountPaise / 100,
  remainingAmount: item.remainingPaise / 100,
  paymentMode: item.paymentMode,
  category: item.category,
  date: item.date,
  time: item.time,
  dueDate: item.dueDate,
  status: item.status,
  remindMe: item.remindMe,
  note: item.note,
  settlements: item.settlements.map((settlement) => ({
    id: String(settlement._id),
    amount: settlement.amountPaise / 100,
    date: settlement.date,
    paymentMode: settlement.paymentMode,
    note: settlement.note,
  })),
  deletedAt: item.deletedAt || null,
  expiresAt: item.expiresAt || (item.deletedAt
    ? new Date(new Date(item.deletedAt).getTime() + 30 * 86400000)
    : null),
  createdAt: item.createdAt,
  updatedAt: item.updatedAt,
});
const sendError = (res, status, message) => res.status(status).json({ success: false, message });
const sendMutationError = (error, res, next) => {
  if (error instanceof MutationTimeoutError || error.code === 'MUTATION_TIMEOUT') {
    return sendError(res, 503, error.message);
  }
  return next(error);
};

const listTransactions = async (req, res, next) => {
  try {
    const limit = Math.min(40, Math.max(1, Number(req.query.limit) || 40));
    const query = { userId: req.user._id, deletedAt: null };
    if ((req.query.from && !isValidDate(String(req.query.from))) || (req.query.to && !isValidDate(String(req.query.to)))) {
      return sendError(res, 400, 'Date filters must be valid ISO dates.');
    }
    if (req.query.type && !TYPES.has(req.query.type)) return sendError(res, 400, 'Invalid transaction type.');
    if (req.query.status && !['pending', 'settled', 'completed'].includes(req.query.status)) return sendError(res, 400, 'Invalid transaction status.');
    if (req.query.paymentMode && !MODES.has(req.query.paymentMode)) return sendError(res, 400, 'Invalid payment mode.');
    if (req.query.sort && !['amount_asc', 'amount_desc', 'date_asc', 'name_asc'].includes(req.query.sort)) return sendError(res, 400, 'Invalid sort order.');
    if (req.query.type && TYPES.has(req.query.type)) query.type = req.query.type;
    if (req.query.status === 'settled') query.status = { $in: ['settled', 'completed'] };
    else if (['pending', 'completed'].includes(req.query.status)) query.status = req.query.status;
    if (MODES.has(req.query.paymentMode)) query.paymentMode = req.query.paymentMode;
    if (req.query.from && datePattern.test(req.query.from)) query.date = { ...query.date, $gte: req.query.from };
    if (req.query.to && datePattern.test(req.query.to)) query.date = { ...query.date, $lte: req.query.to };
    if (req.query.phone) query.phoneKey = normalizePhone(req.query.phone);
    if (req.query.search) {
      const search = String(req.query.search).trim().slice(0, 100);
      if (search) {
        const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        query.$or = [
          { name: { $regex: escaped, $options: 'i' } },
          { phone: { $regex: escaped, $options: 'i' } },
          { note: { $regex: escaped, $options: 'i' } },
          { category: { $regex: escaped, $options: 'i' } },
        ];
      }
    }
    if (req.query.cursor) {
      let cursor;
      try { cursor = JSON.parse(Buffer.from(String(req.query.cursor), 'base64url').toString()); } catch {
        return sendError(res, 400, 'Invalid page cursor.');
      }
      if (!mongoose.isValidObjectId(cursor.id)) {
        return sendError(res, 400, 'Invalid page cursor.');
      }
      if (req.query.sort === 'amount_asc' || req.query.sort === 'amount_desc') {
        if (!Number.isSafeInteger(cursor.amountPaise)) return sendError(res, 400, 'Invalid page cursor.');
        const operator = req.query.sort === 'amount_asc' ? '$gt' : '$lt';
        query.$and = [{ $or: [
          { amountPaise: { [operator]: cursor.amountPaise } },
          { amountPaise: cursor.amountPaise, _id: { [operator]: cursor.id } },
        ] }];
      } else if (req.query.sort === 'name_asc') {
        if (typeof cursor.name !== 'string') return sendError(res, 400, 'Invalid page cursor.');
        query.$and = [{ $or: [
          { name: { $gt: cursor.name } },
          { name: cursor.name, _id: { $gt: cursor.id } },
        ] }];
      } else if (req.query.sort === 'date_asc') {
        if (!isValidDate(cursor.date) || !Number.isFinite(cursor.createdAt)) {
          return sendError(res, 400, 'Invalid page cursor.');
        }
        query.$and = [{
          $or: [
            { date: { $gt: cursor.date } },
            { date: cursor.date, createdAt: { $gt: new Date(cursor.createdAt) } },
            { date: cursor.date, createdAt: new Date(cursor.createdAt), _id: { $gt: cursor.id } },
          ],
        }];
      } else {
        if (!isValidDate(cursor.date) || !Number.isFinite(cursor.createdAt)) {
          return sendError(res, 400, 'Invalid page cursor.');
        }
        query.$and = [{
          $or: [
            { date: { $lt: cursor.date } },
            { date: cursor.date, createdAt: { $lt: new Date(cursor.createdAt) } },
            { date: cursor.date, createdAt: new Date(cursor.createdAt), _id: { $lt: cursor.id } },
          ],
        }];
      }
    }
    const sort = req.query.sort === 'amount_asc' ? { amountPaise: 1, _id: 1 } :
      req.query.sort === 'amount_desc' ? { amountPaise: -1, _id: -1 } :
        req.query.sort === 'date_asc' ? { date: 1, createdAt: 1, _id: 1 } :
          req.query.sort === 'name_asc' ? { name: 1, _id: 1 } : { date: -1, createdAt: -1, _id: -1 };
    let rowsQuery = Transaction.find(query).sort(sort);
    if (req.query.sort === 'name_asc') rowsQuery = rowsQuery.collation({ locale: 'en', strength: 2 });
    const rows = await rowsQuery.limit(limit + 1).lean();
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const last = pageRows[pageRows.length - 1];
    const cursorValue = req.query.sort === 'amount_asc' || req.query.sort === 'amount_desc'
      ? { amountPaise: last?.amountPaise, id: last && String(last._id) }
      : req.query.sort === 'name_asc'
        ? { name: last?.name || '', id: last && String(last._id) }
        : { date: last?.date, createdAt: last?.createdAt?.getTime(), id: last && String(last._id) };
    const nextCursor = hasMore && last
      ? Buffer.from(JSON.stringify(cursorValue)).toString('base64url')
      : null;
    const accountFilter = { userId: req.user._id, deletedAt: null };
    const [summaryRows, totalCount] = await Promise.all([
      Transaction.aggregate([
      { $match: accountFilter },
      { $group: {
        _id: '$type',
        total: { $sum: { $cond: [{ $in: ['$type', ['collect', 'pay']] }, '$remainingPaise', '$amountPaise'] } },
        pendingCount: { $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } },
      } },
      ]),
      Transaction.countDocuments(accountFilter),
    ]);
    const summary = Object.fromEntries((summaryRows || []).map((row) => [row._id, row.total / 100]));
    const pendingCounts = Object.fromEntries((summaryRows || []).map((row) => [row._id, row.pendingCount || 0]));
    res.json({
      success: true,
      records: pageRows.map((row) => serialize({ ...row, settlements: row.settlements || [] })),
      nextCursor,
      totalCount,
      pendingCounts: Object.fromEntries([...TYPES].map((type) => [type, pendingCounts[type] || 0])),
      summary: Object.fromEntries([...TYPES].map((type) => [type, summary[type] || 0])),
    });
  } catch (error) { next(error); }
};

const createTransaction = async (req, res, next) => {
  const deadline = createMutationDeadline();
  let idempotencyKey = '';
  try {
    const body = req.body || {};
    const amountPaise = parsePaise(body.amount);
    const date = String(body.date || '');
    if (!TYPES.has(body.type) || !amountPaise || typeof body.name !== 'string' || !body.name.trim() ||
      !isValidDate(date) || !MODES.has(body.paymentMode)) {
      return sendError(res, 400, 'Provide a valid type, name, positive amount, date, and payment mode.');
    }
    if ((body.type === 'collect' || body.type === 'pay') && body.dueDate && !isValidDate(body.dueDate)) {
      return sendError(res, 400, 'Due date must be a valid ISO date.');
    }
    idempotencyKey = String(body.idempotencyKey || '').slice(0, 80);
    if (idempotencyKey.length < 16) return sendError(res, 400, 'A valid idempotency key is required.');
    const values = {
      userId: req.user._id,
      idempotencyKey,
      type: body.type,
      name: String(body.name).trim().slice(0, 120),
      phone: String(body.phone || '').trim().slice(0, 30),
      phoneKey: normalizePhone(body.phone),
      amountPaise,
      remainingPaise: amountPaise,
      paymentMode: body.paymentMode,
      category: String(body.category || '').trim().slice(0, 80),
      date,
      time: body.time || '',
      dueDate: body.dueDate || '',
      status: body.type === 'collect' || body.type === 'pay' ? 'pending' : 'completed',
      remindMe: body.remindMe === true,
      note: String(body.note || '').trim().slice(0, 1000),
    };
    const transactionQuery = Transaction.findOneAndUpdate(
      { userId: req.user._id, idempotencyKey },
      { $setOnInsert: values },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    );
    const transaction = await runMutationQuery(transactionQuery, deadline);
    const record = serialize(transaction);
    res.status(201).json({ success: true, committed: true, record });
    publishUserSyncEvent(req.user._id, {
      entity: 'transaction',
      operation: 'created',
      recordId: record.id,
      originClientId: req.get?.('x-client-id'),
      payload: { record },
    });
  } catch (error) {
    if (error.code === 11000 && idempotencyKey) {
      try {
        const duplicate = await runMutationQuery(
          Transaction.findOne({ userId: req.user._id, idempotencyKey }),
          deadline,
        );
        if (duplicate) {
          const record = serialize(duplicate);
          res.status(201).json({ success: true, committed: true, record, duplicate: true });
          publishUserSyncEvent(req.user._id, {
            entity: 'transaction',
            operation: 'created',
            recordId: record.id,
            originClientId: req.get?.('x-client-id'),
            payload: { record },
          });
          return;
        }
      } catch (lookupError) {
        return sendMutationError(lookupError, res, next);
      }
      return sendError(res, 409, 'This transaction was already submitted.');
    }
    return sendMutationError(error, res, next);
  }
};

const settleTransaction = async (req, res, next) => {
  const deadline = createMutationDeadline();
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return sendError(res, 400, 'Invalid transaction ID.');
    const amountPaise = parsePaise(req.body?.amount);
    const date = String(req.body?.date || new Date().toISOString().slice(0, 10));
    const paymentMode = req.body?.paymentMode || 'UPI';
    const idempotencyKey = String(req.get?.('idempotency-key') || req.body?.idempotencyKey || '').trim();
    if (!amountPaise || !isValidDate(date) || !MODES.has(paymentMode) || idempotencyKey.length < 16 || idempotencyKey.length > 80) {
      return sendError(res, 400, 'Provide a valid settlement amount, date, and payment mode.');
    }
    const item = await runMutationQuery(
      Transaction.findOne({ _id: req.params.id, userId: req.user._id, deletedAt: null }),
      deadline,
    );
    if (!item || !['collect', 'pay'].includes(item.type)) return sendError(res, 404, 'Open balance not found.');
    const existingSettlement = (item.settlements || []).find((settlement) => settlement.idempotencyKey === idempotencyKey);
    if (existingSettlement) {
      return res.json({ success: true, committed: true, record: serialize(item), duplicate: true });
    }
    if (amountPaise > item.remainingPaise) return sendError(res, 400, 'Settlement cannot exceed the remaining balance.');
    const updateQuery = Transaction.findOneAndUpdate(
      {
        _id: item._id,
        userId: req.user._id,
        remainingPaise: item.remainingPaise,
        status: 'pending',
        deletedAt: null,
        settlements: { $not: { $elemMatch: { idempotencyKey } } },
      },
      {
        $inc: { remainingPaise: -amountPaise },
        $push: { settlements: { idempotencyKey, amountPaise, date, paymentMode, note: String(req.body?.note || '').slice(0, 500) } },
        $set: { status: amountPaise === item.remainingPaise ? 'settled' : 'pending' },
      },
      { new: true, runValidators: true }
    );
    const wasUpdated = await runMutationQuery(updateQuery, deadline);
    if (!wasUpdated) {
      const current = await runMutationQuery(
        Transaction.findOne({ _id: item._id, userId: req.user._id, deletedAt: null }),
        deadline,
      );
      if ((current?.settlements || []).some((settlement) => settlement.idempotencyKey === idempotencyKey)) {
        return res.json({ success: true, committed: true, record: serialize(current), duplicate: true });
      }
      return sendError(res, 409, 'This balance changed. Refresh and retry the settlement.');
    }
    const record = serialize(wasUpdated);
    res.json({ success: true, committed: true, record });
    publishUserSyncEvent(req.user._id, {
      entity: 'transaction',
      operation: 'settled',
      recordId: record.id,
      originClientId: req.get?.('x-client-id'),
      payload: { record },
    });
  } catch (error) { sendMutationError(error, res, next); }
};

const deleteTransaction = async (req, res, next) => {
  const deadline = createMutationDeadline();
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return sendError(res, 400, 'Invalid transaction ID.');
    const deletedAt = new Date();
    const deleted = await runMutationQuery(Transaction.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id, deletedAt: null },
      { deletedAt, expiresAt: new Date(deletedAt.getTime() + 30 * 86400000) },
      { new: true }
    ), deadline);
    if (!deleted) {
      const existing = await runMutationQuery(
        Transaction.findOne({ _id: req.params.id, userId: req.user._id }),
        deadline,
      );
      if (!existing?.deletedAt) return sendError(res, 404, 'Transaction not found.');
      return res.json({ success: true, committed: true, alreadyDeleted: true, record: serialize(existing) });
    }
    const record = serialize(deleted);
    res.json({ success: true, committed: true, record });
    publishUserSyncEvent(req.user._id, {
      entity: 'transaction',
      operation: 'binned',
      recordId: record.id,
      originClientId: req.get?.('x-client-id'),
      payload: { record },
    });
  } catch (error) { sendMutationError(error, res, next); }
};

const restoreTransaction = async (req, res, next) => {
  const deadline = createMutationDeadline();
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return sendError(res, 400, 'Invalid transaction ID.');
    const restored = await runMutationQuery(Transaction.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id, deletedAt: { $gt: new Date(Date.now() - 30 * 86400000) } },
      { deletedAt: null, expiresAt: null },
      { new: true }
    ), deadline);
    if (!restored) {
      const existing = await runMutationQuery(
        Transaction.findOne({ _id: req.params.id, userId: req.user._id, deletedAt: null }),
        deadline,
      );
      if (!existing) return sendError(res, 404, 'Transaction is no longer available to restore.');
      return res.json({ success: true, committed: true, alreadyRestored: true, record: serialize(existing) });
    }
    const record = serialize(restored);
    res.json({ success: true, committed: true, record });
    publishUserSyncEvent(req.user._id, {
      entity: 'transaction',
      operation: 'restored',
      recordId: record.id,
      originClientId: req.get?.('x-client-id'),
      payload: { record },
    });
  } catch (error) { sendMutationError(error, res, next); }
};

const listTrash = async (req, res, next) => {
  try {
    const now = Date.now();
    const day = 86400000;
    const deletedAt = { $gt: new Date(now - 30 * day) };
    const query = { userId: req.user._id, deletedAt };
    const andConditions = [];
    const from = req.query.deletedFrom ? String(req.query.deletedFrom) : '';
    const to = req.query.deletedTo ? String(req.query.deletedTo) : '';
    if ((from && !isValidDate(from)) || (to && !isValidDate(to))) {
      return sendError(res, 400, 'Deleted date filters must be valid ISO dates.');
    }
    if (from && to && from > to) return sendError(res, 400, 'Deleted date range is invalid.');
    if (from) andConditions.push({ deletedAt: { $gte: new Date(`${from}T00:00:00.000Z`) } });
    if (to) andConditions.push({ deletedAt: { $lte: new Date(`${to}T23:59:59.999Z`) } });
    if (req.query.type && !TYPES.has(req.query.type)) return sendError(res, 400, 'Invalid transaction type.');
    if (req.query.paymentMode && !MODES.has(req.query.paymentMode)) return sendError(res, 400, 'Invalid payment mode.');
    if (req.query.window && !['expiring-soon', 'days-8-15', 'days-16-30'].includes(req.query.window)) {
      return sendError(res, 400, 'Invalid expiry window.');
    }
    const sortKey = String(req.query.sort || 'deleted-newest');
    const allowedSorts = new Set(['deleted-newest', 'deleted-oldest', 'expires-soonest', 'amount-high', 'amount-low']);
    if (!allowedSorts.has(sortKey)) return sendError(res, 400, 'Invalid trash sort order.');
    if (req.query.type) query.type = req.query.type;
    if (req.query.paymentMode) query.paymentMode = req.query.paymentMode;
    if (req.query.search) {
      const search = String(req.query.search).trim().slice(0, 100);
      if (search) {
        const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        query.$or = [
          { name: { $regex: escaped, $options: 'i' } },
          { phone: { $regex: escaped, $options: 'i' } },
          { note: { $regex: escaped, $options: 'i' } },
        ];
      }
    }
    if (req.query.window === 'expiring-soon') {
      andConditions.push({ deletedAt: { $lte: new Date(now - 23 * day) } });
    } else if (req.query.window === 'days-8-15') {
      andConditions.push({ deletedAt: { $gt: new Date(now - 23 * day), $lte: new Date(now - 15 * day) } });
    } else if (req.query.window === 'days-16-30') {
      andConditions.push({ deletedAt: { $gt: new Date(now - 15 * day), $lte: new Date(now) } });
    }
    const limit = req.query.limit
      ? Math.min(40, Math.max(1, Number(req.query.limit) || 40))
      : 100;
    const countQuery = { ...query, deletedAt: { ...deletedAt } };
    if (andConditions.length) countQuery.$and = [...andConditions];
    const sort = sortKey === 'deleted-oldest' || sortKey === 'expires-soonest'
      ? { deletedAt: 1, _id: 1 }
      : sortKey === 'amount-high'
        ? { amountPaise: -1, _id: -1 }
        : sortKey === 'amount-low'
          ? { amountPaise: 1, _id: 1 }
          : { deletedAt: -1, _id: -1 };
    if (req.query.cursor) {
      let cursor;
      try { cursor = JSON.parse(Buffer.from(String(req.query.cursor), 'base64url').toString()); } catch {
        return sendError(res, 400, 'Invalid trash page cursor.');
      }
      if (!mongoose.isValidObjectId(cursor.id)) return sendError(res, 400, 'Invalid trash page cursor.');
      const operator = sortKey === 'amount-high' || sortKey === 'deleted-newest' ? '$lt' : '$gt';
      if (sortKey === 'amount-high' || sortKey === 'amount-low') {
        if (!Number.isSafeInteger(cursor.amountPaise)) return sendError(res, 400, 'Invalid trash page cursor.');
        andConditions.push({ $or: [
          { amountPaise: { [operator]: cursor.amountPaise } },
          { amountPaise: cursor.amountPaise, _id: { [operator]: cursor.id } },
        ] });
      } else {
        const cursorDeletedAt = new Date(cursor.deletedAt);
        if (!Number.isFinite(cursorDeletedAt.getTime())) return sendError(res, 400, 'Invalid trash page cursor.');
        andConditions.push({ $or: [
          { deletedAt: { [operator]: cursorDeletedAt } },
          { deletedAt: cursorDeletedAt, _id: { [operator]: cursor.id } },
        ] });
      }
    }
    if (andConditions.length) query.$and = andConditions;
    const [rows, totalCount] = await Promise.all([
      Transaction.find(query).sort(sort).limit(limit + 1).lean(),
      Transaction.countDocuments(countQuery),
    ]);
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const last = pageRows[pageRows.length - 1];
    const cursorValue = sortKey === 'amount-high' || sortKey === 'amount-low'
      ? { amountPaise: last?.amountPaise, id: last && String(last._id) }
      : { deletedAt: last?.deletedAt, id: last && String(last._id) };
    const nextCursor = hasMore && last
      ? Buffer.from(JSON.stringify(cursorValue)).toString('base64url')
      : null;
    res.json({
      success: true,
      records: pageRows.map((row) => serialize({ ...row, settlements: row.settlements || [] })),
      totalCount,
      nextCursor,
    });
  } catch (error) { next(error); }
};

const permanentlyDeleteTransaction = async (req, res, next) => {
  const deadline = createMutationDeadline();
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return sendError(res, 400, 'Invalid transaction ID.');
    const deleted = await runMutationQuery(Transaction.findOneAndDelete({
      _id: req.params.id,
      userId: req.user._id,
      deletedAt: { $ne: null },
    }), deadline);
    res.json({ success: true, committed: true, alreadyDeleted: !deleted });
    if (deleted) {
      publishUserSyncEvent(req.user._id, {
        entity: 'transaction',
        operation: 'permanently_deleted',
        recordId: String(deleted._id),
        originClientId: req.get?.('x-client-id'),
      });
    }
  } catch (error) { sendMutationError(error, res, next); }
};

module.exports = {
  listTransactions,
  createTransaction,
  settleTransaction,
  deleteTransaction,
  restoreTransaction,
  listTrash,
  permanentlyDeleteTransaction,
  streamUserSync,
  parsePaise,
  normalizePhone,
  isValidDate,
};
