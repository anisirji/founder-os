import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app } from 'electron';
import { createRuntime } from '@core/runtime';
import { searchFts, upsertFtsDoc } from '@core/db/fts';
import { createSecretsStore } from './platform/secrets';

/**
 * `<app> --smoke-test`: proves the native module (better-sqlite3), migrations, FTS5, the bus and undo
 * work inside THIS Electron build, then exits. Prints one line: `ANI_SMOKE {json}`. Exit code 0 = pass.
 */
export async function runSmokeTest(): Promise<void> {
  const report: Record<string, unknown> = {
    electron: process.versions.electron,
    node: process.versions.node,
    arch: process.arch,
    packaged: app.isPackaged,
  };
  try {
    report.betterSqlite3 = require.resolve('better-sqlite3');
  } catch {
    /* bundled */
  }
  try {
    const dir = process.env.ANI_DATA_DIR || mkdtempSync(join(tmpdir(), 'anios-smoke-'));
    const rt = createRuntime({ dbPath: join(dir, 'smoke.db') });
    report.sqlite = rt.sqlite.prepare('select sqlite_version() as v').get();
    report.journalMode = rt.sqlite.pragma('journal_mode', { simple: true });
    report.migrations = (rt.sqlite.prepare('select name from _migrations').all() as { name: string }[]).map(
      (r) => r.name,
    );
    report.commands = rt.bus.list().length;
    const projects = await rt.bus.run('list_projects', {});
    if (!projects.ok) throw new Error(projects.error.message);
    report.seededProjects = projects.data.map((p) => p.name);
    const created = await rt.bus.run('create_project', { name: `Smoke ${Date.now()}` });
    if (!created.ok) throw new Error(created.error.message);
    const undone = await rt.bus.run('undo', {});
    if (!undone.ok) throw new Error(undone.error.message);
    report.undo = undone.data;
    upsertFtsDoc(rt.db, 'task', 'smoke', 'native module loaded in packaged build');
    report.fts = searchFts(rt.db, 'packaged').length === 1;
    await rt.close();
    if (process.argv.includes('--smoke-secrets')) {
      // Opt-in: touches the macOS Keychain ("Founder OS Safe Storage").
      const secrets = createSecretsStore(join(dir, 'secrets.json'));
      secrets.set('smoke.test', 'value-123');
      report.secrets = {
        available: secrets.isAvailable(),
        roundTrip: secrets.get('smoke.test') === 'value-123',
        has: secrets.has('smoke.test'),
      };
      secrets.delete('smoke.test');
      if (!(report.secrets as { roundTrip: boolean }).roundTrip) throw new Error('secrets round trip failed');
    }
    report.ok = report.fts === true && (report.seededProjects as string[]).length === 5;
  } catch (err) {
    report.ok = false;
    report.error = err instanceof Error ? `${err.message}\n${err.stack}` : String(err);
  }
  process.stdout.write(`ANI_SMOKE ${JSON.stringify(report)}\n`);
  app.exit(report.ok ? 0 : 1);
}
