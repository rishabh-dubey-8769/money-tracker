const test = require('node:test');
const assert = require('node:assert/strict');
const { timeoutMs } = require('../../shared/mutationPolicy.json');
const { MutationTimeoutError, runMutationQuery } = require('../utils/mutationDeadline');

test('mutation queries receive a bounded MongoDB maxTimeMS', async () => {
  let maxTimeMs;
  const query = {
    maxTimeMS(value) {
      maxTimeMs = value;
      return this;
    },
    then(resolve, reject) {
      return Promise.resolve('committed').then(resolve, reject);
    },
  };
  assert.equal(await runMutationQuery(query, Date.now() + timeoutMs), 'committed');
  assert.ok(maxTimeMs > 0);
  assert.ok(maxTimeMs <= timeoutMs - 1500);
});

test('mutation query deadlines reject requests that do not settle in budget', async () => {
  await assert.rejects(
    runMutationQuery(new Promise(() => {}), Date.now() + 25),
    MutationTimeoutError,
  );
});

test('MongoDB maxTimeMS errors are reported as rejected mutations', async () => {
  const error = Object.assign(new Error('execution time limit exceeded'), {
    code: 50,
    codeName: 'MaxTimeMSExpired',
  });
  await assert.rejects(
    runMutationQuery(Promise.reject(error), Date.now() + timeoutMs),
    MutationTimeoutError,
  );
});
