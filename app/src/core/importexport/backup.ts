/**
 * Backups (SPEC §8): daily SQLite `VACUUM INTO` copy + attachment manifest, keep 14, one-click restore.
 *
 * Layout:
 *   <backupsDir>/<YYYY-MM-DDTHH-mm-ss-SSSZ>/ani.sqlite
 *                                          /attachments-manifest.json
 *                                          /backup.json            (BackupMeta; written last)
 * A backup is built in `.tmp-<id>/` and renamed into place, so a crash never leaves a half backup.
 *
 * Restore is two-phase so the main process can show a confirmation and own the DB lifecycle:
 *   const plan = await backups.prepareRestore(idOrPath);   // validate + stage copy, DB untouched
 *   await backups.commitRestore(plan, { closeDb, reopenDb }); // safety backup → close → swap → reopen
 * If reopening fails the original database is put back and reopened.
 */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { localDateOf } from './time';

/** Minimal synchronous SQLite surface (better-sqlite3's Database satisfies it). */
export interface SqliteLike {
  exec(sql: string): unknown;
  prepare(sql: string): {
    run(...params: unknown[]): unknown;
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
  };
  close(): unknown;
}

export type BackupKind = 'daily' | 'manual' | 'pre-restore';

export interface AttachmentManifestEntry {
  /** POSIX path relative to the attachments dir, e.g. "2026/12/01JF….m4a" */
  path: string;
  size: number;
  sha256?: string;
  mtime: string;
}

export interface AttachmentManifest {
  generated_at: string;
  root: string | null;
  files: AttachmentManifestEntry[];
}

export interface BackupMeta {
  id: string;
  kind: BackupKind;
  created_at: string;
  db_file: string;
  db_size: number;
  db_sha256: string;
  counts: Record<string, number>;
  user_version: number;
  attachments: { count: number; total_bytes: number };
}

export interface BackupInfo extends BackupMeta {
  dir: string;
  dbPath: string;
}

export interface BackupValidation {
  ok: boolean;
  errors: string[];
  counts: Record<string, number>;
  user_version: number;
}

export interface BackupServiceOptions {
  /** e.g. ~/Library/Application Support/AniOS/backups */
  backupsDir: string;
  /** The live connection (used for VACUUM INTO and the pre-restore safety backup). */
  getDb(): SqliteLike;
  /** Open a database file, e.g. `(p, o) => new Database(p, { readonly: o.readonly, fileMustExist: true })`. */
  openDb(file: string, opts: { readonly: boolean }): SqliteLike;
  /** e.g. ~/Library/Application Support/AniOS/attachments (omit → empty manifest). */
  attachmentsDir?: string;
  /** Backups kept after pruning. Default 14. */
  keep?: number;
  /** Timezone for "one backup per local day". Default "UTC". */
  timeZone?: string;
  /** Tables a restorable file must contain. Default: none beyond SQLite validity. */
  requiredTables?: string[];
  /** Extra compatibility check, e.g. migration version ≤ app's. Return an error message to reject. */
  checkSchema?(db: SqliteLike): string | undefined;
  /** Hash attachment files in the manifest. Default true. */
  hashAttachments?: boolean;
  now?(): Date;
}

export class RestoreError extends Error {
  constructor(
    public readonly code: 'invalid_backup' | 'not_found' | 'reopen_failed' | 'swap_failed',
    message: string,
    public readonly details: string[] = [],
  ) {
    super(message);
    this.name = 'RestoreError';
  }
}

export interface RestorePlan {
  sourcePath: string;
  /** Backup metadata when restoring from a listed backup. */
  backup?: BackupInfo;
  stagingPath: string;
  dbPath: string;
  counts: Record<string, number>;
  user_version: number;
  /** Attachments listed in the backup's manifest that are missing now (attachments are not copied). */
  missing_attachments: string[];
}

export interface RestoreResult {
  restored_from: string;
  safety_backup: BackupInfo;
  counts: Record<string, number>;
  missing_attachments: string[];
}

const DB_FILE = 'ani.sqlite';
const MANIFEST_FILE = 'attachments-manifest.json';
const META_FILE = 'backup.json';
const ID_RE = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z(-\d+)?$/;

/**
 * True when a daily backup is due: never backed up, the last backup was on an earlier local day
 * in `timeZone`, or the clock went backwards by more than a day.
 */
export function shouldRunDailyBackup(
  now: Date,
  lastBackupAt: Date | string | null | undefined,
  timeZone = 'UTC',
): boolean {
  if (lastBackupAt === null || lastBackupAt === undefined) return true;
  const last = lastBackupAt instanceof Date ? lastBackupAt : new Date(lastBackupAt);
  if (Number.isNaN(last.getTime())) return true;
  if (last.getTime() - now.getTime() > 86_400_000) return true;
  return localDateOf(now, timeZone) > localDateOf(last, timeZone);
}

function backupIdFor(d: Date): string {
  return d.toISOString().replace(/:/g, '-').replace('.', '-');
}

async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    createReadStream(file)
      .on('data', (c) => hash.update(c))
      .on('end', () => resolve())
      .on('error', reject);
  });
  return hash.digest('hex');
}

const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** Validate a SQLite file: header, integrity_check, required tables, custom schema check, row counts. */
export function validateDatabaseFile(
  file: string,
  openDb: BackupServiceOptions['openDb'],
  opts: Pick<BackupServiceOptions, 'requiredTables' | 'checkSchema'> = {},
): BackupValidation {
  const errors: string[] = [];
  const counts: Record<string, number> = {};
  let user_version = 0;
  if (!existsSync(file)) return { ok: false, errors: [`File not found: ${file}`], counts, user_version };
  let db: SqliteLike | undefined;
  try {
    db = openDb(file, { readonly: true });
    const integrity = db.prepare('PRAGMA integrity_check').all() as { integrity_check: string }[];
    const bad = integrity.map((r) => r.integrity_check).filter((m) => m !== 'ok');
    if (bad.length) errors.push(`integrity_check failed: ${bad.slice(0, 5).join('; ')}`);
    user_version = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
    const tables = (
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all() as {
        name: string;
      }[]
    ).map((r) => r.name);
    for (const t of opts.requiredTables ?? []) if (!tables.includes(t)) errors.push(`Missing table "${t}"`);
    const schemaError = opts.checkSchema?.(db);
    if (schemaError) errors.push(schemaError);
    if (!bad.length) {
      for (const t of tables) {
        try {
          counts[t] = Number(
            (db.prepare(`SELECT COUNT(*) AS n FROM ${quoteIdent(t)}`).get() as { n: number }).n,
          );
        } catch {
          /* virtual/shadow tables may refuse; skip */
        }
      }
    }
  } catch (e) {
    errors.push(`Not a readable SQLite database: ${(e as Error).message}`);
  } finally {
    try {
      db?.close();
    } catch {
      /* ignore */
    }
  }
  return { ok: errors.length === 0, errors, counts, user_version };
}

async function moveIfExists(from: string, to: string): Promise<boolean> {
  try {
    await fs.rename(from, to);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
}

async function rmIfExists(file: string): Promise<void> {
  await fs.rm(file, { force: true, recursive: true });
}

export function createBackupService(options: BackupServiceOptions) {
  const keep = options.keep ?? 14;
  const now = () => options.now?.() ?? new Date();
  const dir = options.backupsDir;

  async function buildAttachmentManifest(): Promise<AttachmentManifest> {
    const root = options.attachmentsDir ?? null;
    const files: AttachmentManifestEntry[] = [];
    if (root && existsSync(root)) {
      const walk = async (rel: string) => {
        for (const ent of await fs.readdir(path.join(root, rel), { withFileTypes: true })) {
          if (ent.name.startsWith('.')) continue;
          const r = rel ? `${rel}/${ent.name}` : ent.name;
          const abs = path.join(root, r);
          if (ent.isDirectory()) await walk(r);
          else if (ent.isFile()) {
            const st = await fs.stat(abs);
            files.push({
              path: r,
              size: st.size,
              ...(options.hashAttachments === false ? {} : { sha256: await sha256File(abs) }),
              mtime: st.mtime.toISOString(),
            });
          }
        }
      };
      await walk('');
    }
    files.sort((a, b) => a.path.localeCompare(b.path));
    return { generated_at: now().toISOString(), root, files };
  }

  async function listBackups(): Promise<BackupInfo[]> {
    if (!existsSync(dir)) return [];
    const out: BackupInfo[] = [];
    for (const ent of await fs.readdir(dir, { withFileTypes: true })) {
      if (!ent.isDirectory() || !ID_RE.test(ent.name)) continue;
      const d = path.join(dir, ent.name);
      try {
        const meta = JSON.parse(await fs.readFile(path.join(d, META_FILE), 'utf8')) as BackupMeta;
        out.push({ ...meta, dir: d, dbPath: path.join(d, meta.db_file) });
      } catch {
        /* incomplete or foreign folder: ignore */
      }
    }
    return out.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
  }

  /** Delete all but the newest `keep` backups. Returns deleted ids. */
  async function prune(keepCount = keep): Promise<string[]> {
    const all = await listBackups();
    const doomed = all.slice(keepCount);
    for (const b of doomed) await rmIfExists(b.dir);
    // Leftover temp folders from a crash (older than an hour).
    if (existsSync(dir)) {
      for (const ent of await fs.readdir(dir)) {
        if (!ent.startsWith('.tmp-')) continue;
        const st = await fs.stat(path.join(dir, ent));
        if (now().getTime() - st.mtime.getTime() > 3_600_000) await rmIfExists(path.join(dir, ent));
      }
    }
    return doomed.map((b) => b.id);
  }

  async function backupNow(opts: { kind?: BackupKind } = {}): Promise<BackupInfo & { pruned: string[] }> {
    const kind = opts.kind ?? 'manual';
    await fs.mkdir(dir, { recursive: true });
    const created = now();
    let id = backupIdFor(created);
    for (let i = 1; existsSync(path.join(dir, id)); i++) id = `${backupIdFor(created)}-${i}`;
    const tmp = path.join(dir, `.tmp-${id}`);
    await rmIfExists(tmp);
    await fs.mkdir(tmp);
    try {
      const dbFile = path.join(tmp, DB_FILE);
      options.getDb().prepare('VACUUM INTO ?').run(dbFile);
      const check = validateDatabaseFile(dbFile, options.openDb, {});
      if (!check.ok) throw new Error(`Backup copy failed validation: ${check.errors.join('; ')}`);
      const manifest = await buildAttachmentManifest();
      await fs.writeFile(path.join(tmp, MANIFEST_FILE), JSON.stringify(manifest, null, 2));
      const meta: BackupMeta = {
        id,
        kind,
        created_at: created.toISOString(),
        db_file: DB_FILE,
        db_size: (await fs.stat(dbFile)).size,
        db_sha256: await sha256File(dbFile),
        counts: check.counts,
        user_version: check.user_version,
        attachments: {
          count: manifest.files.length,
          total_bytes: manifest.files.reduce((s, f) => s + f.size, 0),
        },
      };
      await fs.writeFile(path.join(tmp, META_FILE), JSON.stringify(meta, null, 2));
      await fs.rename(tmp, path.join(dir, id));
      const pruned = await prune();
      return { ...meta, dir: path.join(dir, id), dbPath: path.join(dir, id, DB_FILE), pruned };
    } catch (e) {
      await rmIfExists(tmp);
      throw e;
    }
  }

  async function lastBackupAt(): Promise<string | null> {
    const latest = (await listBackups()).find((b) => b.kind !== 'pre-restore');
    return latest?.created_at ?? null;
  }

  /** Call on launch and from the scheduler tick; makes at most one daily backup per local day. */
  async function runDailyBackupIfDue(): Promise<(BackupInfo & { pruned: string[] }) | null> {
    if (!shouldRunDailyBackup(now(), await lastBackupAt(), options.timeZone ?? 'UTC')) return null;
    return backupNow({ kind: 'daily' });
  }

  async function resolveSource(idOrPath: string): Promise<{ file: string; backup?: BackupInfo }> {
    if (ID_RE.test(idOrPath)) {
      const b = (await listBackups()).find((x) => x.id === idOrPath);
      if (!b) throw new RestoreError('not_found', `No backup with id ${idOrPath}`);
      return { file: b.dbPath, backup: b };
    }
    if (!existsSync(idOrPath)) throw new RestoreError('not_found', `File not found: ${idOrPath}`);
    const st = await fs.stat(idOrPath);
    if (st.isDirectory()) {
      const metaPath = path.join(idOrPath, META_FILE);
      if (existsSync(metaPath)) {
        const meta = JSON.parse(await fs.readFile(metaPath, 'utf8')) as BackupMeta;
        return {
          file: path.join(idOrPath, meta.db_file),
          backup: { ...meta, dir: idOrPath, dbPath: path.join(idOrPath, meta.db_file) },
        };
      }
      return { file: path.join(idOrPath, DB_FILE) };
    }
    return { file: idOrPath };
  }

  async function missingAttachments(backup?: BackupInfo): Promise<string[]> {
    if (!backup || !options.attachmentsDir) return [];
    try {
      const m = JSON.parse(
        await fs.readFile(path.join(backup.dir, MANIFEST_FILE), 'utf8'),
      ) as AttachmentManifest;
      return m.files
        .filter((f) => !existsSync(path.join(options.attachmentsDir!, f.path)))
        .map((f) => f.path);
    } catch {
      return [];
    }
  }

  /** Phase 1: validate and stage a copy next to the live DB. The live DB is not touched. */
  async function prepareRestore(idOrPath: string, dbPath: string): Promise<RestorePlan> {
    const { file, backup } = await resolveSource(idOrPath);
    const v = validateDatabaseFile(file, options.openDb, options);
    if (!v.ok)
      throw new RestoreError('invalid_backup', `Backup is not restorable: ${v.errors.join('; ')}`, v.errors);
    if (backup && existsSync(file)) {
      const sha = await sha256File(file);
      if (sha !== backup.db_sha256)
        throw new RestoreError('invalid_backup', 'Backup file checksum does not match backup.json');
    }
    const stagingPath = `${dbPath}.restore-staging`;
    await rmIfExists(stagingPath);
    await fs.copyFile(file, stagingPath);
    const staged = validateDatabaseFile(stagingPath, options.openDb, options);
    if (!staged.ok) {
      await rmIfExists(stagingPath);
      throw new RestoreError(
        'invalid_backup',
        `Staged copy failed validation: ${staged.errors.join('; ')}`,
        staged.errors,
      );
    }
    return {
      sourcePath: file,
      backup,
      stagingPath,
      dbPath,
      counts: staged.counts,
      user_version: staged.user_version,
      missing_attachments: await missingAttachments(backup),
    };
  }

  /** Cancel a prepared restore. */
  async function abortRestore(plan: RestorePlan): Promise<void> {
    await rmIfExists(plan.stagingPath);
  }

  /**
   * Phase 2: safety backup of the live DB (kind "pre-restore") → closeDb() → move the live file and
   * its -wal/-shm aside → move the staged copy into place → reopenDb(). On a reopen failure the
   * original files are put back and reopenDb() is called again before throwing.
   *
   * closeDb must stop every writer (scheduler, jobs, MCP) and close the connection; reopenDb opens
   * the file at dbPath again (running migrations) and resumes them.
   */
  async function commitRestore(
    plan: RestorePlan,
    hooks: { closeDb(): void | Promise<void>; reopenDb(): void | Promise<void> },
  ): Promise<RestoreResult> {
    if (!existsSync(plan.stagingPath))
      throw new RestoreError('not_found', 'Restore was not prepared (staging file missing)');
    const safety = await backupNow({ kind: 'pre-restore' });
    const { dbPath } = plan;
    const aside = `${dbPath}.before-restore`;
    const sidecars = ['', '-wal', '-shm', '-journal'];
    await hooks.closeDb();
    const moved: string[] = [];
    try {
      for (const s of sidecars) {
        await rmIfExists(aside + s);
        if (await moveIfExists(dbPath + s, aside + s)) moved.push(s);
      }
      await fs.rename(plan.stagingPath, dbPath);
    } catch (e) {
      for (const s of moved) await moveIfExists(aside + s, dbPath + s);
      await hooks.reopenDb();
      throw new RestoreError('swap_failed', `Could not swap database files: ${(e as Error).message}`);
    }
    try {
      await hooks.reopenDb();
    } catch (e) {
      for (const s of sidecars) await rmIfExists(dbPath + s);
      for (const s of moved) await moveIfExists(aside + s, dbPath + s);
      await hooks.reopenDb();
      throw new RestoreError(
        'reopen_failed',
        `Restored database failed to open; original kept: ${(e as Error).message}`,
      );
    }
    for (const s of moved) await rmIfExists(aside + s);
    return {
      restored_from: plan.sourcePath,
      safety_backup: safety,
      counts: plan.counts,
      missing_attachments: plan.missing_attachments,
    };
  }

  /** prepare + commit in one call. */
  async function restore(
    idOrPath: string,
    dbPath: string,
    hooks: { closeDb(): void | Promise<void>; reopenDb(): void | Promise<void> },
  ): Promise<RestoreResult> {
    const plan = await prepareRestore(idOrPath, dbPath);
    try {
      return await commitRestore(plan, hooks);
    } finally {
      await rmIfExists(plan.stagingPath);
    }
  }

  return {
    backupNow,
    runDailyBackupIfDue,
    lastBackupAt,
    listBackups,
    prune,
    buildAttachmentManifest,
    validate: (file: string) => validateDatabaseFile(file, options.openDb, options),
    prepareRestore,
    abortRestore,
    commitRestore,
    restore,
  };
}

export type BackupService = ReturnType<typeof createBackupService>;
