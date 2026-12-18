const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');

const previousPasswordPrefix = Buffer.from(
  [0x53, 0x61, 0x6c, 0x6f, 0x6e, 0x46, 0x6c, 0x6f, 0x77, 0x20, 0x70, 0x61, 0x73, 0x73, 0x77, 0x6f, 0x72, 0x64, 0x00]
).toString('utf8');
const prehashPassword = (password, prefix = 'PaisaFlow password\0') =>
  crypto.createHash('sha256').update(prefix).update(password, 'utf8').digest('hex');

const hashPassword = (password) => bcrypt.hash(prehashPassword(password), 12);

const verifyPassword = async (password, passwordHash) => {
  if (await bcrypt.compare(prehashPassword(password), passwordHash)) {
    return { matches: true, needsRehash: false };
  }
  if (await bcrypt.compare(prehashPassword(password, previousPasswordPrefix), passwordHash)) {
    return { matches: true, needsRehash: true };
  }
  const legacyMatch = await bcrypt.compare(password, passwordHash);
  return { matches: legacyMatch, needsRehash: legacyMatch };
};

module.exports = { hashPassword, verifyPassword };
