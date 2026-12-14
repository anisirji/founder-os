// Runs `<electron> --smoke-test` against the dev build (out/) or the packaged .app (--packaged) and checks
// that better-sqlite3 + migrations + FTS5 + bus + undo work inside that Electron. Exit 0 = pass.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const packaged = process.argv.includes('--packaged');
const require = createRequire(import.meta.url);

const exe = packaged
  ? join(appDir, 'dist', 'mac-arm64', 'Founder OS.app', 'Contents', 'MacOS', 'Founder OS')
  : require('electron');
if (!existsSync(exe)) {
  console.error(`Not found: ${exe}${packaged ? ' (run pnpm package first)' : ''}`);
  process.exit(1);
}
mkdirSync(join(appDir, '.tmp'), { recursive: true });
const dataDir = mkdtempSync(join(appDir, '.tmp', 'smoke-'));
const env = { ...process.env, ANI_DATA_DIR: dataDir };
delete env.ELECTRON_RUN_AS_NODE;

const extra = process.argv.includes('--secrets') ? ['--smoke-secrets'] : [];
const args = packaged ? ['--smoke-test', ...extra] : [appDir, '--smoke-test', ...extra];
const res = spawnSync(exe, args, { env, encoding: 'utf8', timeout: 45_000 });
rmSync(dataDir, { recursive: true, force: true });
const line = (res.stdout || '').split('\n').find((l) => l.startsWith('ANI_SMOKE '));
if (!line) {
  console.error('No ANI_SMOKE line. status=', res.status, '\nstdout:', res.stdout, '\nstderr:', res.stderr);
  process.exit(1);
}
const report = JSON.parse(line.slice('ANI_SMOKE '.length));
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok && res.status === 0 ? 0 : 1);
