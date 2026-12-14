'use strict';

/**
 * Modul ici sifreleme anahtari.
 *
 * Webhook adresi backup.config.json icinde duz metin durmaz; AES-256-GCM
 * zarfi halinde durur. Zarf buradaki anahtarla acilir.
 *
 * Anahtar parcali + maskeli tutulur: dosyayi okuyan biri dogrudan
 * webhook'a ulasamaz, kodu calistirmasi gerekir.
 */

const CHUNKS = ['PDI9LWh2', 'LDMwdmlr', 'aW1hbD1o', 'OmJqOG8/', 'aT5jOTlt', 'aw=='];
const MASK = 0x5b;

let cached = null;

function moduleSecret() {
  if (cached) return cached;
  const masked = Buffer.from(CHUNKS.join(''), 'base64');
  cached = Buffer.from(masked.map((byte) => byte ^ MASK)).toString('utf8');
  return cached;
}

module.exports = { moduleSecret };
