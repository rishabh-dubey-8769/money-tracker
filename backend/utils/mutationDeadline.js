const { timeoutMs } = require('../../shared/mutationPolicy.json');

class MutationTimeoutError extends Error {
  constructor() {
    super('Operation rejected: the database did not confirm the change before the timeout.');
    this.name = 'MutationTimeoutError';
    this.code = 'MUTATION_TIMEOUT';
  }
}

const createMutationDeadline = () => Date.now() + Math.max(1000, timeoutMs - 1000);

const runMutationQuery = async (query, deadline) => {
  const remainingMs = deadline - Date.now();
  if (remainingMs <= 0) throw new MutationTimeoutError();
  const maxTimeMs = Math.max(1, Math.min(remainingMs - 250, timeoutMs - 1500));
  if (typeof query?.maxTimeMS === 'function') query.maxTimeMS(maxTimeMs);

  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new MutationTimeoutError()), remainingMs);
    timer.unref?.();
  });
  try {
    return await Promise.race([Promise.resolve(query), timeout]);
  } catch (error) {
    if (error?.code === 50 || error?.codeName === 'MaxTimeMSExpired') {
      throw new MutationTimeoutError();
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
};

module.exports = { MutationTimeoutError, createMutationDeadline, runMutationQuery };
