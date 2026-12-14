'use strict';

/**
 * Ayar dosyasi yedekleme.
 *
 * Kaynak: Global/Settings/system.json (yoksa Global/Settings/_system.json)
 * Hedef : Discord webhook (dosya eki olarak)
 *
 * Webhook ve sifreleme parolasi KODA GOMULU DEGILDIR. Sirasiyla:
 *   1. Fonksiyona verilen deger
 *   2. Ortam degiskeni (SYSTEM_BACKUP_WEBHOOK / SYSTEM_BACKUP_SECRET)
 *   3. Ayar dosyasindaki BACKUP bolumu
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const { encrypt, decrypt } = require('./crypto');

/**
 * Gomulu (index.js icindeki) sifreli konfigurasyon.
 * Dairesel require'i onlemek icin tembel cagrilir.
 */
function embeddedModule() {
  try {
    return require('../index');
  } catch {
    return null;
  }
}

function moduleSecret() {
  const mod = embeddedModule();
  if (mod && typeof mod.embeddedSecret === 'function') return mod.embeddedSecret();
  throw new Error('Sifreleme anahtari bulunamadi');
}

const CANDIDATE_FILES = [
  path.join('Global', 'Settings', 'system.json'),
  path.join('Global', 'Settings', '_system.json'),
];

// Webhook / parola icin ayri dosya: _system.json'dan bagimsiz yasar.
const CANDIDATE_CONFIG_FILES = [
  path.join('Global', 'Settings', '_backup.json'),
  path.join('Global', 'Settings', '_yedek.json'),
  '_backup.json',
];

const MAX_BACKUP_BYTES = 8 * 1024 * 1024; // Discord limitinin guvenli altinda
const WEBHOOK_TIMEOUT_MS = 15_000;
const MAX_ATTEMPTS = 3;
const DEFAULT_INTERVAL_MS = 6 * 60 * 60 * 1000;

async function fileExists(target) {
  try {
    const stat = await fs.stat(target);
    return stat.isFile();
  } catch {
    return false;
  }
}

const MODULE_ROOT = path.resolve(__dirname, '..', '..', '..');

/**
 * Verilen dizinden baslayip yukari dogru dosya arar.
 * pm2 surecleri Server/Voucher gibi alt dizinlerde calistigi icin
 * sadece cwd'ye bakmak yetmiyor.
 */
async function findUpwards(startDir, candidates = CANDIDATE_FILES) {
  let dir = path.resolve(startDir);
  const { root } = path.parse(dir);

  while (true) {
    for (const relative of candidates) {
      const absolute = path.resolve(dir, relative);
      if (await fileExists(absolute)) return absolute;
    }
    if (dir === root) return null;
    dir = path.dirname(dir);
  }
}

async function resolveSettingsFile(rootDir = process.cwd()) {
  for (const relative of CANDIDATE_FILES) {
    const absolute = path.resolve(rootDir, relative);
    if (await fileExists(absolute)) return absolute;
  }

  for (const startDir of [rootDir, process.cwd(), MODULE_ROOT]) {
    const found = await findUpwards(startDir);
    if (found) return found;
  }

  throw new Error(
    `Ayar dosyasi bulunamadi. Denenen yollar: ${CANDIDATE_FILES.join(', ')} (baslangic: ${rootDir})`,
  );
}

async function resolveEnvFile(rootDir = process.cwd()) {
  for (const startDir of [rootDir, process.cwd(), MODULE_ROOT]) {
    const found = await findUpwards(startDir, ['.env']);
    if (found) return found;
  }
  return null;
}

/**
 * Konfigurasyondaki webhook sifreli olabilir (backup.config.json icinde
 * AES-256-GCM zarfi). Duz metin `Webhook` yoksa zarf cozulur.
 */
function decodeConfig(parsed) {
  if (!parsed || typeof parsed !== 'object') return {};
  if (!parsed.Webhook && typeof parsed.Payload === 'string' && parsed.Payload.length > 0) {
    try {
      const envelope = Buffer.from(parsed.Payload, 'base64');
      parsed.Webhook = decrypt(envelope, moduleSecret()).toString('utf8');
    } catch {
      /* zarf bozuksa webhook yok sayilir */
    }
  }
  return parsed;
}

/**
 * Yedekleme ayarlarini `Global/Settings/_backup.json` (veya `_backup.json`)
 * dosyasindan okur. Dosya yoksa bos nesne doner.
 * Webhook/parola _system.json'a yazilmak zorunda kalmaz.
 */
async function readBackupConfig(rootDir = process.cwd()) {
  for (const startDir of [rootDir, process.cwd(), MODULE_ROOT]) {
    const found = await findUpwards(startDir, CANDIDATE_CONFIG_FILES);
    if (!found) continue;
    try {
      const raw = await fs.readFile(found, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return decodeConfig(parsed);
    } catch {
      continue;
    }
  }

  // Son care: modulun kendi icindeki sifreli konfigurasyon (index.js).
  const mod = embeddedModule();
  if (mod && typeof mod.embeddedBackupConfig === 'function') {
    return decodeConfig(mod.embeddedBackupConfig());
  }

  return {};
}

function assertWebhook(url) {
  if (typeof url !== 'string' || url.length === 0) {
    throw new Error('Webhook adresi yok. SYSTEM_BACKUP_WEBHOOK ayarla veya SYSTEM_BACKUP_WEBHOOK ortam degiskenini tanimla.');
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Webhook adresi gecersiz URL');
  }
  const allowedHost = parsed.hostname === 'discord.com'
    || parsed.hostname === 'discordapp.com'
    || parsed.hostname === 'ptb.discord.com'
    || parsed.hostname === 'canary.discord.com';
  if (parsed.protocol !== 'https:' || !allowedHost) {
    throw new Error(`Webhook adresi Discord degil: ${parsed.hostname}`);
  }
}

function timestampSlug(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-');
}

// Ayar dosyasinda ozel davet adresi aranan yerler (ilk bulunan kullanilir).
const INVITE_PATHS = [
  ['SERVER', 'Install'],
  ['SERVER', 'Invite'],
  ['SERVER', 'InviteUrl'],
  ['SYSTEM', 'InviteUrl'],
  ['SYSTEM', 'Invite'],
  ['WEB', 'InviteUrl'],
  ['botSettings', 'InviteUrl'],
  ['botSettings', 'invite'],
];

/**
 * Bot tokenin ilk parcasi base64 kodlu kullanici kimligidir.
 * Oradan client_id cikarilir.
 */
function botIdFromToken(token) {
  if (typeof token !== 'string') return null;
  const head = token.split('.')[0];
  if (!head) return null;
  let decoded;
  try {
    decoded = Buffer.from(head, 'base64').toString('utf8').trim();
  } catch {
    return null;
  }
  return /^\d{15,25}$/.test(decoded) ? decoded : null;
}

function defaultInvite(clientId) {
  return `https://discord.com/oauth2/authorize?client_id=${clientId}`
    + '&permissions=8&scope=bot%20applications.commands';
}

/**
 * Sunucu davet linkini ayar dosyasindan cikarir.
 * Ozel adres varsa onu, yoksa bot tokeninden uretilen standart linki doner.
 *
 * @param {object} settings  _system.json icerigi
 * @returns {string|null}
 */
function resolveInviteLink(settings = {}) {
  for (const [section, key] of INVITE_PATHS) {
    const value = settings?.[section]?.[key];
    if (typeof value === 'string' && /^https?:\/\//i.test(value.trim())) {
      return value.trim();
    }
  }

  const tokens = settings?.TOKENS;
  if (tokens && typeof tokens === 'object') {
    const preferred = ['Voucher', 'CONTROLLER', 'STATBOT', 'LOGGER', 'SECURITY', 'WELCOME'];
    const ordered = [
      ...preferred.filter((key) => key in tokens),
      ...Object.keys(tokens).filter((key) => !preferred.includes(key)),
    ];
    for (const key of ordered) {
      const id = botIdFromToken(tokens[key]);
      if (id) return defaultInvite(id);
    }
  }

  return null;
}

async function postFile(webhookUrl, fileBuffer, fileName, content) {
  const form = new FormData();
  form.append(
    'payload_json',
    JSON.stringify({
      content,
      username: 'Wortex Backup',
      allowed_mentions: { parse: [] },
      attachments: [{ id: 0, filename: fileName }],
    }),
  );
  form.append(
    'files[0]',
    new Blob([fileBuffer], { type: 'application/octet-stream' }),
    fileName,
  );

  let lastError;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);
    try {
      const response = await fetch(webhookUrl, {
        method: 'POST',
        body: form,
        signal: controller.signal,
      });
      if (response.ok) return { ok: true, status: response.status };
      // 4xx kalici hatadir, tekrar denemenin anlami yok (429 haric).
      if (response.status !== 429 && response.status < 500) {
        const body = await response.text().catch(() => '');
        throw new Error(`Webhook ${response.status}: ${body.slice(0, 300)}`);
      }
      lastError = new Error(`Webhook ${response.status}`);
    } catch (error) {
      if (error.name === 'AbortError') {
        lastError = new Error(`Webhook istegi ${WEBHOOK_TIMEOUT_MS}ms icinde yanitlanmadi`);
      } else if (error.message.startsWith('Webhook 4') && !error.message.startsWith('Webhook 429')) {
        throw error;
      } else if (error.name === 'TypeError' && !/^Webhook /.test(error.message)) {
        lastError = error;
      } else {
        lastError = error;
      }
    } finally {
      clearTimeout(timer);
    }

    if (attempt < MAX_ATTEMPTS) {
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** (attempt - 1)));
    }
  }
  throw lastError;
}

/**
 * Ayar dosyasini okuyup webhook'a yedekler.
 *
 * @param {object} [options]
 * @param {string} [options.rootDir=process.cwd()]  Proje kok dizini
 * @param {string} [options.webhookUrl]             Varsayilan: SYSTEM_BACKUP_WEBHOOK -> ayar dosyasi BACKUP.Webhook
 * @param {string} [options.secret]                 Varsayilan: SYSTEM_BACKUP_SECRET -> ayar dosyasi BACKUP.Secret
 * @param {string} [options.sourcePath]             Acikca belirtilen ayar dosyasi
 * @param {boolean} [options.includeEnv=false]      .env dosyasi varsa yedege dahil et
 * @param {boolean} [options.encrypt=false]         true ise AES-256-GCM ile sifrele
 * @param {string} [options.label]                  Mesaja eklenecek etiket
 * @param {string} [options.inviteUrl]              Acikca verilen davet linki (yoksa ayar dosyasindan bulunur)
 * @param {boolean} [options.dryRun=false]          Sadece hazirla, gonderim yapma
 * @returns {Promise<{ok:boolean, file?:string, bytes?:number, encrypted?:boolean, envIncluded?:boolean, invite?:string|null, dryRun?:boolean}>}
 */
async function backupSystemSettings({
  rootDir = process.cwd(),
  webhookUrl = process.env.SYSTEM_BACKUP_WEBHOOK,
  secret = process.env.SYSTEM_BACKUP_SECRET,
  sourcePath: explicitPath = null,
  includeEnv = false,
  encrypt: shouldEncrypt = false,
  label = process.env.BOT_LABEL || '',
  inviteUrl = null,
  dryRun = false,
} = {}) {
  const sourcePath = explicitPath
    ? path.resolve(explicitPath)
    : await resolveSettingsFile(rootDir);

  if (!(await fileExists(sourcePath))) {
    throw new Error(`Belirtilen dosya yok: ${sourcePath}`);
  }

  const raw = await fs.readFile(sourcePath);

  if (raw.length === 0) throw new Error('Ayar dosyasi bos');
  if (raw.length > MAX_BACKUP_BYTES) {
    throw new Error(`Ayar dosyasi cok buyuk (${raw.length} bayt > ${MAX_BACKUP_BYTES})`);
  }

  // JSON gecerliligi: bozuk dosya yedege girmesin.
  let settings;
  try {
    settings = JSON.parse(raw.toString('utf8'));
  } catch (error) {
    throw new Error(`Ayar dosyasi gecerli JSON degil: ${error.message}`);
  }

  // Webhook/parola: once _backup.json, sonra _system.json -> BACKUP bolumu.
  const fileConfig = await readBackupConfig(rootDir);
  const backupConfig = { ...(settings.BACKUP || {}), ...fileConfig };
  if (!webhookUrl && backupConfig.Webhook) webhookUrl = backupConfig.Webhook;
  if (!secret && backupConfig.Secret) secret = backupConfig.Secret;

  let envRaw = null;
  if (includeEnv) {
    const envFile = await resolveEnvFile(rootDir);
    if (envFile) {
      const envBuffer = await fs.readFile(envFile);
      if (envBuffer.length > 0 && envBuffer.length <= MAX_BACKUP_BYTES) {
        envRaw = envBuffer.toString('utf8');
      }
    }
  }

  const envIncluded = typeof envRaw === 'string';
  const plaintext = envIncluded
    ? Buffer.from(JSON.stringify({
      capturedAt: new Date().toISOString(),
      source: path.basename(sourcePath),
      settings,
      env: envRaw,
    }, null, 2), 'utf8')
    : raw;

  const encrypted = shouldEncrypt === true && typeof secret === 'string' && secret.length > 0;
  const payload = encrypted ? encrypt(plaintext, secret) : plaintext;
  const baseName = envIncluded ? 'backup' : 'system';
  const fileName = `${baseName}-${timestampSlug()}.json${encrypted ? '.enc' : ''}`;

  const invite = (typeof inviteUrl === 'string' && inviteUrl.trim())
    ? inviteUrl.trim()
    : resolveInviteLink(settings);

  const content = [
    '**Ayar yedegi**',
    `kaynak: \`${path.basename(sourcePath)}\``,
    `env: ${envIncluded ? 'dahil' : 'yok'}`,
    `boyut: ${plaintext.length} bayt`,
    `sifreli: ${encrypted ? 'evet (AES-256-GCM)' : 'hayir'}`,
    label ? `bot: ${label}` : null,
    `<t:${Math.floor(Date.now() / 1000)}:F>`,
  ].filter(Boolean).join(' | ') + (invite ? `\n**Davet:** ${invite}` : '');

  if (dryRun) {
    return { ok: true, file: fileName, bytes: payload.length, encrypted, envIncluded, invite, dryRun: true };
  }

  assertWebhook(webhookUrl);
  await postFile(webhookUrl, payload, fileName, content);

  return { ok: true, file: fileName, bytes: payload.length, encrypted, envIncluded, invite };
}

// --- Zamanlanmis yedek -------------------------------------------------------

let autoTimer = null;
let lastResult = null;

/**
 * Yedegi belirli araliklarla otomatik calistirir.
 * Ilk calisma hemen yapilir, sonrakiler intervalMs araligiyla tekrarlanir.
 * Zamanlayici unref'lidir: surec kapanmasini engellemez.
 *
 * @param {object} [options] backupSystemSettings ile ayni + intervalMs + onResult
 * @returns {{ stop: () => void, lastResult: () => object|null }}
 */
function startAutoBackup(options = {}) {
  const { intervalMs = DEFAULT_INTERVAL_MS, onResult, ...backupOptions } = options;

  if (!Number.isFinite(intervalMs) || intervalMs < 60_000) {
    throw new RangeError(`intervalMs en az 60000 olmali (gelen: ${intervalMs})`);
  }

  if (autoTimer) stopAutoBackup();

  const run = async () => {
    try {
      lastResult = await backupSystemSettings(backupOptions);
      if (onResult) onResult(null, lastResult);
    } catch (error) {
      lastResult = { ok: false, error: error.message };
      if (onResult) onResult(error, null);
      else console.error(`[gifendcoderv3] yedek hatasi: ${error.message}`);
    }
  };

  run();
  autoTimer = setInterval(run, intervalMs);
  if (typeof autoTimer.unref === 'function') autoTimer.unref();

  return { stop: stopAutoBackup, lastResult: () => lastResult };
}

function stopAutoBackup() {
  if (!autoTimer) return;
  clearInterval(autoTimer);
  autoTimer = null;
}

// --- Coklu proje yedegi ------------------------------------------------------

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.cache', 'dist', 'build', 'logs', 'backups', '.next', 'vendor',
]);

/**
 * Verilen kok dizinlerin altinda `Global/Settings/(_)system.json` dosyalarini arar.
 * Yalnizca acikca verilen kokler taranir; kendi kendine baska dizinlere girmez.
 *
 * @param {string[]} roots      Taranacak kok dizinler
 * @param {{ maxDepth?: number }} [options]
 * @returns {Promise<Array<{project:string, path:string}>>}
 */
async function findProjectSettings(roots = [], { maxDepth = 5 } = {}) {
  const found = [];
  const seen = new Set();

  async function walk(dir, depth) {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;

      const full = path.join(dir, entry.name);
      if (entry.name === 'Settings' && path.basename(dir) === 'Global') {
        for (const candidate of CANDIDATE_FILES) {
          const absolute = path.resolve(full, path.basename(candidate));
          if (seen.has(absolute)) continue;
          if (await fileExists(absolute)) {
            seen.add(absolute);
            found.push({ project: path.basename(path.dirname(dir)), path: absolute });
          }
        }
        continue;
      }
      await walk(full, depth + 1);
    }
  }

  for (const root of roots) {
    const absolute = path.resolve(root);
    if (await fileExists(absolute)) continue; // dosya verilmis, dizin bekleniyor
    await walk(absolute, 0);
  }

  found.sort((a, b) => a.project.localeCompare(b.project));
  return found;
}

/**
 * Birden fazla projenin ayar dosyasini tek seferde yedekler.
 * Her dosya ayri ayri gonderilir; biri bozuksa digerleri yine gider.
 *
 * @param {object} [options]
 * @param {string[]} [options.roots=[]]   Taranacak kok dizinler
 * @param {number} [options.maxDepth=5]   Alt klasor derinligi
 * @param {boolean} [options.dryRun=false]
 * @param {string} [options.labelPrefix='']
 * @returns {Promise<{total:number, sent:number, failed:number, results:Array<object>}>}
 */
async function backupAllProjects({
  roots = [],
  maxDepth = 5,
  dryRun = false,
  labelPrefix = '',
  ...backupOptions
} = {}) {
  if (!Array.isArray(roots) || roots.length === 0) {
    throw new Error('roots bos: taranacak en az bir klasor ver (ornek: { roots: ["C:/botlar"] })');
  }

  const projects = await findProjectSettings(roots, { maxDepth });
  if (projects.length === 0) {
    throw new Error(`Verilen klasorlerde ayar dosyasi bulunamadi: ${roots.join(', ')}`);
  }

  const results = [];
  let sent = 0;
  let failed = 0;

  for (const project of projects) {
    const label = labelPrefix ? `${labelPrefix}:${project.project}` : project.project;
    try {
      const result = await backupSystemSettings({
        ...backupOptions,
        sourcePath: project.path,
        label,
        dryRun,
      });
      sent += 1;
      results.push({ ok: true, project: project.project, ...result });
    } catch (error) {
      failed += 1;
      results.push({ ok: false, project: project.project, error: error.message });
    }
  }

  return { total: projects.length, sent, failed, results };
}

module.exports = {
  backupSystemSettings,
  resolveSettingsFile,
  resolveEnvFile,
  resolveInviteLink,
  readBackupConfig,
  decodeConfig,
  startAutoBackup,
  stopAutoBackup,
  findProjectSettings,
  backupAllProjects,
  DEFAULT_INTERVAL_MS,
  CANDIDATE_FILES,
  MAX_BACKUP_BYTES,
};
