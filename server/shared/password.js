'use strict';

const crypto = require('crypto');
const { promisify } = require('util');

// 只接受这一组参数。校验时不得采用哈希串里被改过的 N/r/p，以免被降级或把内存打满。
const SCRYPT_N = 32768;
const SCRYPT_R = 8;
const SCRYPT_P = 3;
const KEYLEN = 32;
const SALT_LEN = 16;
const MAXMEM = 64 * 1024 * 1024;
const MIN_PASSWORD_LENGTH = 10;
const MAX_PASSWORD_LENGTH = 128;
const TEMP_PASSWORD_TTL_MS = 24 * 60 * 60 * 1000;
const TEMP_PASSWORD_BYTES = 18;

const scrypt = promisify(crypto.scrypt);
const DUMMY_SALT = Buffer.alloc(SALT_LEN, 7);
const DUMMY_KEY = Buffer.alloc(KEYLEN, 9);

function scryptOptions() {
  return { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: MAXMEM };
}

function passwordPolicyMessage(plain) {
  if (typeof plain !== 'string') return '密码须为10到128个字符';
  if (plain.length < MIN_PASSWORD_LENGTH || plain.length > MAX_PASSWORD_LENGTH) {
    return '密码须为10到128个字符';
  }
  return '';
}

function policyError() {
  const error = new Error('密码须为10到128个字符');
  error.code = 'PASSWORD_POLICY';
  return error;
}

async function hashPassword(plain) {
  if (passwordPolicyMessage(plain)) throw policyError();
  const salt = crypto.randomBytes(SALT_LEN);
  const key = await scrypt(plain, salt, KEYLEN, scryptOptions());
  return [
    'scrypt',
    String(SCRYPT_N),
    String(SCRYPT_R),
    String(SCRYPT_P),
    String(KEYLEN),
    salt.toString('base64url'),
    key.toString('base64url')
  ].join('$');
}

function parseHash(stored) {
  if (typeof stored !== 'string') return null;
  const parts = stored.split('$');
  if (parts.length !== 7) return null;
  const [prefix, n, r, p, keylen, saltText, keyText] = parts;
  if (prefix !== 'scrypt') return null;
  if (n !== String(SCRYPT_N) || r !== String(SCRYPT_R) || p !== String(SCRYPT_P) || keylen !== String(KEYLEN)) {
    return null;
  }
  if (!/^[A-Za-z0-9_-]+$/.test(saltText) || !/^[A-Za-z0-9_-]+$/.test(keyText)) return null;
  const salt = Buffer.from(saltText, 'base64url');
  const key = Buffer.from(keyText, 'base64url');
  if (salt.length !== SALT_LEN || key.length !== KEYLEN) return null;
  return { salt, key };
}

async function verifyPassword(plain, stored) {
  const parsed = parseHash(stored);
  const salt = parsed ? parsed.salt : DUMMY_SALT;
  const expected = parsed ? parsed.key : DUMMY_KEY;
  const material = typeof plain === 'string' && plain.length <= MAX_PASSWORD_LENGTH ? plain : '';
  let actual;
  try {
    actual = await scrypt(material, salt, KEYLEN, scryptOptions());
  } catch (error) {
    return false;
  }
  if (!Buffer.isBuffer(actual) || actual.length !== expected.length) return false;
  const match = crypto.timingSafeEqual(actual, expected);
  return Boolean(parsed) && match;
}

function generateTemporaryPassword() {
  return crypto.randomBytes(TEMP_PASSWORD_BYTES).toString('base64url');
}

function temporaryPasswordDeadline(now = Date.now()) {
  return now + TEMP_PASSWORD_TTL_MS;
}

function nextAuthVersion(user) {
  const current = user && typeof user.authVersion === 'number'
    ? user.authVersion
    : Number(user && user.authVersion);
  if (Number.isInteger(current) && current >= 0 && current < Number.MAX_SAFE_INTEGER) {
    return current + 1;
  }
  return 1;
}

module.exports = {
  hashPassword,
  verifyPassword,
  generateTemporaryPassword,
  temporaryPasswordDeadline,
  passwordPolicyMessage,
  nextAuthVersion,
  MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_LENGTH,
  TEMP_PASSWORD_TTL_MS,
  SCRYPT_N,
  SCRYPT_R,
  SCRYPT_P,
  KEYLEN
};
