const { randomUUID } = require('node:crypto');
const TransactionSyncEvent = require('../models/transactionSyncEvent');

const subscribers = new Map();
const deliveredEventIds = new Set();
const deliveredEventOrder = [];
let relayTimer = null;
let relayRunning = false;
let persistenceEnabled = false;

const rememberEvent = (eventId) => {
  if (deliveredEventIds.has(eventId)) return false;
  deliveredEventIds.add(eventId);
  deliveredEventOrder.push(eventId);
  if (deliveredEventOrder.length > 5000) {
    deliveredEventIds.delete(deliveredEventOrder.shift());
  }
  return true;
};

const deliver = (event) => {
  if (!event?.eventId || !rememberEvent(event.eventId)) return;
  const clients = subscribers.get(String(event.userId));
  if (!clients) return;
  let message;
  try {
    message = `event: sync\ndata: ${JSON.stringify(event)}\n\n`;
  } catch (error) {
    console.error('[TransactionSync] Could not serialize a sync event:', error.message);
    return;
  }
  for (const client of clients) {
    if (event.originClientId && event.originClientId === client.clientId) continue;
    try {
      client.response.write(message);
    } catch (error) {
      console.error('[TransactionSync] Could not write to an event stream:', error.message);
    }
  }
};

const publishUserSyncEvent = (userId, {
  entity = 'transaction',
  operation,
  recordId = '',
  originClientId = '',
  payload = null,
}) => {
  const event = {
    eventId: randomUUID(),
    userId: String(userId),
    entity,
    operation,
    recordId: String(recordId || ''),
    originClientId: String(originClientId || '').slice(0, 80),
    payload,
    occurredAt: new Date().toISOString(),
  };
  deliver(event);
  if (persistenceEnabled && TransactionSyncEvent.db.readyState === 1) {
    try {
      void TransactionSyncEvent.create({
        ...event,
        userId,
        createdAt: new Date(event.occurredAt),
      }).catch((error) => {
        console.error('[TransactionSync] Could not persist a sync event:', error.message);
      });
    } catch (error) {
      console.error('[TransactionSync] Could not persist a sync event:', error.message);
    }
  }
  return event;
};

const subscribeUser = (userId, response, clientId = '') => {
  const key = String(userId);
  const clients = subscribers.get(key) || new Set();
  const client = { response, clientId: String(clientId || '').slice(0, 80) };
  clients.add(client);
  subscribers.set(key, clients);
  return () => {
    clients.delete(client);
    if (!clients.size) subscribers.delete(key);
  };
};

const streamUserSync = (req, res) => {
  res.status(200);
  res.set({
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'Content-Type': 'text/event-stream; charset=utf-8',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();
  res.write('retry: 1500\n');
  res.write(`event: ready\ndata: ${JSON.stringify({ connected: true })}\n\n`);
  const unsubscribe = subscribeUser(req.user._id, res, req.query.clientId);
  const heartbeat = setInterval(() => {
    if (!res.writableEnded) res.write(': keep-alive\n\n');
  }, 15000);
  heartbeat.unref?.();
  res.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
};

const pollPersistedEvents = async () => {
  if (relayRunning || TransactionSyncEvent.db.readyState !== 1) return;
  relayRunning = true;
  try {
    const recentEvents = await TransactionSyncEvent.find({
      createdAt: { $gte: new Date(Date.now() - 30000) },
    }).sort({ createdAt: 1, _id: 1 }).limit(2000).lean();
    recentEvents.forEach(deliver);
  } catch (error) {
    console.error('[TransactionSync] Event relay poll failed:', error.message);
  } finally {
    relayRunning = false;
  }
};

const startTransactionSyncRelay = () => {
  if (relayTimer) return;
  persistenceEnabled = true;
  relayTimer = setInterval(() => { void pollPersistedEvents(); }, 500);
  relayTimer.unref?.();
  void pollPersistedEvents();
};

const stopTransactionSyncRelay = () => {
  persistenceEnabled = false;
  if (relayTimer) {
    clearInterval(relayTimer);
    relayTimer = null;
  }
};

module.exports = {
  publishUserSyncEvent,
  subscribeUser,
  startTransactionSyncRelay,
  stopTransactionSyncRelay,
  streamUserSync,
};
