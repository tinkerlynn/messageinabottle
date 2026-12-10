import crypto from 'node:crypto';

const PARAMS = { N: 16384, r: 8, p: 1 };
const KEYLEN = 64;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, KEYLEN, PARAMS);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

// A fixed hash to compare against when the email is unknown, so a missing
// account takes as long to reject as a wrong password.
const DUMMY = hashPassword(crypto.randomBytes(16).toString('hex'));

export function verifyPassword(password, stored) {
  const [scheme, saltHex, hashHex] = (stored || DUMMY).split('$');
  if (scheme !== 'scrypt') return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length, PARAMS);
  return crypto.timingSafeEqual(actual, expected) && Boolean(stored);
}

export function newToken() {
  return crypto.randomBytes(32).toString('base64url');
}

export function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}
