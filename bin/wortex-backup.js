#!/usr/bin/env node
'use strict';

/**
 * CLI: ayar dosyasi yedegi.
 *
 *   wortex-backup                       # bu projenin _system.json'i
 *   wortex-backup --dry-run
 *   wortex-backup --label "gunluk"
 *   wortex-backup --all C:/botlar       # kok altindaki tum projeler
 *   wortex-backup --all C:/botlar --all D:/projeler
 */

const path = require('node:path');
const { backupSystemSettings, backupAllProjects } = require('../src/backup');

function parseArgs(argv) {
  const options = { roots: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--label') options.label = argv[++i];
    else if (arg === '--root') options.rootDir = path.resolve(argv[++i]);
    else if (arg === '--all') {
      const next = argv[i + 1];
      if (next && !next.startsWith('-')) {
        options.roots.push(path.resolve(next));
        i += 1;
      } else {
        options.roots.push(process.cwd());
      }
    }
    else if (arg === '--encrypt') options.encrypt = true;
    else if (arg === '--depth') options.maxDepth = Number(argv[++i]);
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));

  try {
    if (options.roots.length > 0) {
      const { roots, ...rest } = options;
      const summary = await backupAllProjects({ roots, ...rest });
      for (const item of summary.results) {
        console.log(
          item.ok
            ? `[ok]   ${item.project.padEnd(20)} ${item.file} (${item.bytes} bayt)`
            : `[hata] ${item.project.padEnd(20)} ${item.error}`,
        );
      }
      console.log(`[wortex-backup] ${summary.sent}/${summary.total} gonderildi, ${summary.failed} hatali`);
      process.exitCode = summary.failed > 0 ? 1 : 0;
      return;
    }

    const result = await backupSystemSettings(options);
    console.log(
      `[wortex-backup] tamam: ${result.file} (${result.bytes} bayt, sifreli: ${result.encrypted ? 'evet' : 'hayir'}${result.dryRun ? ', dry-run' : ''})`,
    );
    process.exitCode = 0;
  } catch (error) {
    console.error(`[wortex-backup] hata: ${error.message}`);
    process.exitCode = 1;
  }
}

main();
