require('dotenv').config({ quiet: true });

const mongoose = require('mongoose');
const app = require('./trackerApp');
const Transaction = require('./models/transaction');
const TransactionSyncEvent = require('./models/transactionSyncEvent');
const { startTransactionSyncRelay, stopTransactionSyncRelay } = require('./utils/transactionSync');
const bootstrapTrackerUser = require('./scripts/bootstrapTrackerUser');

const start = async () => {
  let startupStep = 'configuration validation';
  let closingAfterStartupFailure = false;
  try {
    if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
      throw new Error('JWT_SECRET must be set to a random value of at least 32 characters.');
    }
    const uri = process.env.DB_URI || process.env.MONGO_URI;
    if (!uri) throw new Error('Set DB_URI to your MongoDB connection string.');

    startupStep = 'MongoDB connection';
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
    const database = mongoose.connection.name;
    console.log(`MongoDB Connected "${database} ✅"`);
    mongoose.connection.on('disconnected', () => {
      if (!closingAfterStartupFailure) {
        console.error('[MongoDB] Connection lost. Database-backed requests may fail.');
      }
    });
    mongoose.connection.on('reconnected', () => {
      console.log('[MongoDB] Connection restored.');
    });
    mongoose.connection.on('error', (error) => {
      console.error('[MongoDB] Connection error:', error.message);
    });

    startupStep = 'transaction index setup';
    await Promise.all([Transaction.createIndexes(), TransactionSyncEvent.createIndexes()]);
    startTransactionSyncRelay();

    startupStep = 'optional account setup';
    await bootstrapTrackerUser();

    startupStep = 'API listener';
    const port = Number(process.env.PORT) || 5000;
    const server = app.listen(port);
    server.on('close', stopTransactionSyncRelay);
    server.once('listening', () => {
      console.log(`[PaisaFlow] API listening on port ${port}.`);
    });
    server.on('error', (error) => {
      if (server.listening) {
        console.error(`[PaisaFlow] API server error: ${error.message}`);
        return;
      }
      console.error(`[PaisaFlow] API failed to listen on port ${port}: ${error.message}`);
      closingAfterStartupFailure = true;
      mongoose.disconnect().catch((disconnectError) => {
        console.error('[MongoDB] Could not close the connection after startup failed:', disconnectError.message);
      });
      process.exitCode = 1;
    });
  } catch (error) {
    console.error(`[PaisaFlow] Startup failed during ${startupStep}: ${error.message}`);
    closingAfterStartupFailure = true;
    try {
      await mongoose.disconnect();
    } catch (disconnectError) {
      console.error('[MongoDB] Could not close the connection after startup failed:', disconnectError.message);
    }
    process.exitCode = 1;
  }
};

start();
