const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { hashPassword, verifyPassword } = require('../utils/password');

test('new password hashes verify without rehashing and previous namespaced hashes upgrade on login', async () => {
  const password = 'tracker-password';
  const currentHash = await hashPassword(password);
  assert.deepEqual(await verifyPassword(password, currentHash), { matches: true, needsRehash: false });

  const previousPrefix = Buffer.from([
    0x53, 0x61, 0x6c, 0x6f, 0x6e, 0x46, 0x6c, 0x6f, 0x77, 0x20,
    0x70, 0x61, 0x73, 0x73, 0x77, 0x6f, 0x72, 0x64, 0x00,
  ]).toString('utf8');
  const previousPrehash = crypto.createHash('sha256').update(previousPrefix).update(password, 'utf8').digest('hex');
  const previousHash = await bcrypt.hash(previousPrehash, 4);
  assert.deepEqual(await verifyPassword(password, previousHash), { matches: true, needsRehash: true });
});
