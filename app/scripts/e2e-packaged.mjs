// Runs the Playwright smoke suite against the packaged app in dist/ (run `pnpm package` first).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const exe = join(appDir, 'dist', 'mac-arm64', 'Founder OS.app', 'Contents', 'MacOS', 'Founder OS');
if (!existsSync(exe)) {
  console.error(`Not found: ${exe} (run pnpm package first)`);
  process.exit(1);
}
const env = { ...process.env, ANI_E2E_EXECUTABLE: exe };
delete env.ELECTRON_RUN_AS_NODE;
const res = spawnSync('pnpm', ['exec', 'playwright', 'test'], { cwd: appDir, env, stdio: 'inherit' });
process.exit(res.status ?? 1);
