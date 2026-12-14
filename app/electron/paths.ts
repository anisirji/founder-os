import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app } from 'electron';
import { resolveDataDir, type DataDirResult } from '@core/platform/dataDir';

/**
 * Data directory:
 * - ANI_DATA_DIR env (tests, smoke checks) wins; no migration
 * - packaged: ~/Library/Application Support/FounderOS
 * - dev:      ~/Library/Application Support/FounderOS-dev
 * On the first launch after the rename the pre-rename folder is moved here (see core/platform/dataDir.ts).
 * Must be called before `app.whenReady()` and before requestSingleInstanceLock().
 */
export function configureDataDir(opts: { migrate?: boolean } = {}): DataDirResult {
  let result: DataDirResult;
  if (process.env.ANI_DATA_DIR) {
    result = { status: 'current', dir: process.env.ANI_DATA_DIR };
  } else if (opts.migrate === false) {
    // --smoke-test without ANI_DATA_DIR: never touch the real data folders.
    result = { status: 'fresh', dir: mkdtempSync(join(tmpdir(), 'founderos-smoke-')) };
  } else {
    result = resolveDataDir({ appData: app.getPath('appData'), packaged: app.isPackaged });
    // The old app still runs from the old folder: point this process at a scratch folder so the real
    // FounderOS folder is not created empty; main shows a message and quits.
    if (result.status === 'blocked')
      result = { ...result, dir: mkdtempSync(join(tmpdir(), 'founderos-blocked-')) };
  }
  app.setPath('userData', result.dir);
  app.setPath('sessionData', join(result.dir, 'session'));
  return result;
}

export const dataPaths = (userData: string) => ({
  userData,
  db: join(userData, 'ani.db'),
  attachments: join(userData, 'attachments'),
  backups: join(userData, 'backups'),
  secrets: join(userData, 'secrets.json'),
  /** your own first-run seed (plan, templates, parked list, profile); see core/importexport/seed.ts */
  seed: join(userData, 'seed'),
});

/** App resources (tray icons…): <app>/resources, inside the asar when packaged. */
export const resourcePath = (...p: string[]) => join(__dirname, '../../resources', ...p);
