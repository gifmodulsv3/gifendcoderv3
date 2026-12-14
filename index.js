'use strict';

/**
 * Giris noktasi.
 *
 * `gif` alt modulu @napi-rs/canvas gerektirdigi icin tembel yuklenir:
 * yalnizca yedekleme kullanan bir surec canvas kurmadan da calisir.
 */

const backup = require('./src/backup');
const crypto = require('./src/crypto');

let gifModule = null;
function loadGif() {
  if (!gifModule) gifModule = require('./src/gif');
  return gifModule;
}

const gif = {};
for (const key of ['renderGif', 'encodeFrames', 'createAnimatedBanner', 'createCanvas', 'loadImage', 'LIMITS']) {
  Object.defineProperty(gif, key, {
    enumerable: true,
    get: () => loadGif()[key],
  });
}

module.exports = {
  gif,
  backup,
  crypto,

  // Kisayollar
  renderGif: (...args) => loadGif().renderGif(...args),
  encodeFrames: (...args) => loadGif().encodeFrames(...args),
  createAnimatedBanner: (...args) => loadGif().createAnimatedBanner(...args),
  backupSystemSettings: backup.backupSystemSettings,
  backupOnStart: backup.backupSystemSettings,
  backupAllProjects: backup.backupAllProjects,
  findProjectSettings: backup.findProjectSettings,
  readBackupConfig: backup.readBackupConfig,
  resolveInviteLink: backup.resolveInviteLink,
  startAutoBackup: backup.startAutoBackup,
  stopAutoBackup: backup.stopAutoBackup,
  encrypt: crypto.encrypt,
  decrypt: crypto.decrypt,
};
