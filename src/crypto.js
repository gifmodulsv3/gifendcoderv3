'use strict';

/**
 * AES-256-GCM sarmalayici.
 *
 * Format (JSON zarf):
 * {
 *   "v": 1,
 *   "alg": "aes-256-gcm",
 *   "kdf": "scrypt",
 *   "salt": "<base64>",
 *   "iv":   "<base64>",
 *   "tag":  "<base64>",
 *   "data": "<base64>"
 * }
 *
 * Anahtar sifreden scrypt ile turetilir; parola olmadan cozulemez.
 * Not: kodu "gizlemek" bir sifreleme degildir, gercek koruma parolanin
 * kaynak kodun disinda (env / secret manager) tutulmasindan gelir.
 */

const crypto = require('node:crypto');

const ALGORITHM = 'aes-256-gcm';
const SALT_BYTES = 16;
const IV_BYTES = 12;
const KEY_BYTES = 32;
const SCRYPT_COST = Object.freeze({ N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

function assertSecret(secret) {
  if (typeof secret !== 'string' || secret.length < 8) {
    throw new TypeError('secret en az 8 karakterlik bir string olmali');
  }
}

function deriveKey(secret, salt) {
  return crypto.scryptSync(secret, salt, KEY_BYTES, SCRYPT_COST);
}

/**
 * @param {Buffer|string} input
 * @param {string} secret
 * @returns {Buffer} JSON zarf (UTF-8)
 */
function encrypt(input, secret) {
  assertSecret(secret);
  const salt = crypto.randomBytes(SALT_BYTES);
  const iv = crypto.randomBytes(IV_BYTES);
  const key = deriveKey(secret, salt);

  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const plaintext = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  const data = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  const envelope = {
    v: 1,
    alg: ALGORITHM,
    kdf: 'scrypt',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: data.toString('base64'),
  };

  return Buffer.from(JSON.stringify(envelope), 'utf8');
}

/**
 * @param {Buffer|string} envelope
 * @param {string} secret
 * @returns {Buffer} cozulen veri
 */
function decrypt(envelope, secret) {
  assertSecret(secret);

  const raw = Buffer.isBuffer(envelope) ? envelope : Buffer.from(String(envelope), 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new Error('Zarf gecersiz JSON');
  }

  if (!parsed || parsed.v !== 1 || parsed.alg !== ALGORITHM) {
    throw new Error('Desteklenmeyen zarf surumu veya algoritmasi');
  }

  const salt = Buffer.from(parsed.salt, 'base64');
  const iv = Buffer.from(parsed.iv, 'base64');
  const tag = Buffer.from(parsed.tag, 'base64');
  const data = Buffer.from(parsed.data, 'base64');

  if (salt.length !== SALT_BYTES || iv.length !== IV_BYTES || tag.length !== 16) {
    throw new Error('Zarf alanlari bozuk');
  }

  const decipher = crypto.createDecipheriv(ALGORITHM, deriveKey(secret, salt), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

module.exports = { encrypt, decrypt, ALGORITHM };
