import {
  appendFileSync,
  existsSync,
  lstatSync,
  readFileSync,
  readlinkSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

/**
 * Data directory names under ~/Library/Application Support, and the one-time move from the pre-rename
 * folder (DECISIONS 27: the app was called "Ani OS" and kept its data in AniOS / AniOS-dev).
 *
 * Pure Node (no electron import) so it is unit-tested against a temp dir. electron/paths.ts calls it
 * before app.setPath('userData') and before the single-instance lock.
 */
export const DATA_DIR_NAME = { packaged: 'FounderOS', dev: 'FounderOS-dev' } as const;
export const LEGACY_DATA_DIR_NAME = { packaged: 'AniOS', dev: 'AniOS-dev' } as const;

/** Written into the new folder after a move; read at boot to check secrets and show the one-time notice. */
export const RENAME_MARKER_FILE = 'rename-migration.json';
/** Plain-text log of the move (and of any reason it did not happen). */
export const RENAME_LOG_FILE = 'rename-migration.log';

export interface RenameMarker {
  from: string;
  to: string;
  movedAt: string;
  /** True until the stored secrets were test-decrypted once under the new Keychain item. */
  secretsCheckPending: boolean;
  /** True once the one-time "your data moved" notice was shown. */
  noticeShown: boolean;
  /** Secret names found undecryptable after the move. */
  secretsNeedingReentry?: string[];
}

export type DataDirResult =
  | { status: 'fresh' | 'current'; dir: string }
  | { status: 'moved'; dir: string; from: string }
  /** The old app is still running from the old folder: nothing was moved (quit it, then reopen). */
  | { status: 'blocked'; dir: string; from: string }
  /** The move failed: the old folder is used in place, untouched. */
  | { status: 'failed'; dir: string; from: string; error: string };

export interface ResolveDataDirOptions {
  /** app.getPath('appData'), i.e. ~/Library/Application Support. */
  appData: string;
  packaged: boolean;
  now?: () => Date;
  log?: (message: string) => void;
  /** Liveness check for the PID in a Chromium SingletonLock (injectable for tests). */
  isPidAlive?: (pid: number) => boolean;
}

function defaultIsPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * True when another Electron process holds the folder's single-instance lock. Chromium keeps a
 * `SingletonLock` symlink whose target is "<hostname>-<pid>"; a stale link (dead pid) does not count.
 */
export function folderInUse(dir: string, isPidAlive = defaultIsPidAlive): boolean {
  const lock = join(dir, 'SingletonLock');
  try {
    if (!lstatSync(lock).isSymbolicLink()) return false;
    const pid = Number(readlinkSync(lock).split('-').pop());
    return isPidAlive(pid);
  } catch {
    return false;
  }
}

export function readRenameMarker(dir: string): RenameMarker | null {
  try {
    return JSON.parse(readFileSync(join(dir, RENAME_MARKER_FILE), 'utf8')) as RenameMarker;
  } catch {
    return null;
  }
}

export function writeRenameMarker(dir: string, marker: RenameMarker): void {
  writeFileSync(join(dir, RENAME_MARKER_FILE), JSON.stringify(marker, null, 2) + '\n');
}

export function appendRenameLog(dir: string, message: string, now = new Date()): void {
  try {
    appendFileSync(join(dir, RENAME_LOG_FILE), `${now.toISOString()} ${message}\n`);
  } catch {
    /* logging must never break startup */
  }
}

/**
 * Picks the data folder and, on the first launch after the rename, MOVES the old folder to the new name
 * with one rename(2) — atomic on the same volume, so the database, WAL, attachments, backups, exports,
 * secrets.json and the browser session all arrive together or not at all. Nothing is ever deleted:
 * - new folder exists → use it (an old folder next to it is left alone and logged);
 * - only the old folder exists and the old app is not running → move it, write the marker + log;
 * - the old app is running → `blocked` (caller quits; nothing touched);
 * - the move throws → `failed`, keep using the old folder where it is.
 */
export function resolveDataDir(o: ResolveDataDirOptions): DataDirResult {
  const log = o.log ?? ((m: string) => console.warn(`[data-dir] ${m}`));
  const now = o.now ?? (() => new Date());
  const kind = o.packaged ? 'packaged' : 'dev';
  const dir = join(o.appData, DATA_DIR_NAME[kind]);
  const from = join(o.appData, LEGACY_DATA_DIR_NAME[kind]);

  if (existsSync(dir)) {
    if (existsSync(from) && !readRenameMarker(dir)) {
      log(`both ${from} and ${dir} exist; using ${dir} and leaving ${from} untouched`);
    }
    return { status: 'current', dir };
  }
  if (!existsSync(from)) return { status: 'fresh', dir };

  if (folderInUse(from, o.isPidAlive)) {
    log(`not moving ${from}: the previous app is still running from it`);
    return { status: 'blocked', dir, from };
  }

  try {
    renameSync(from, dir);
  } catch (e) {
    const error = (e as Error).message;
    log(`could not move ${from} to ${dir} (${error}); using ${from} in place`);
    appendRenameLog(from, `move to ${dir} failed: ${error}; data left in place`, now());
    return { status: 'failed', dir: from, from, error };
  }
  const movedAt = now();
  writeRenameMarker(dir, {
    from,
    to: dir,
    movedAt: movedAt.toISOString(),
    secretsCheckPending: true,
    noticeShown: false,
  });
  appendRenameLog(dir, `moved data folder ${from} -> ${dir}`, movedAt);
  log(`moved data folder ${from} -> ${dir}`);
  return { status: 'moved', dir, from };
}
