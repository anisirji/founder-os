/**
 * App wiring for backups (SPEC §8): daily `VACUUM INTO` copies + attachment manifest in <userData>/backups (keep 14),
 * and restore.
 *
 * Restore runs on the LIVE connection instead of swapping files: the backup is validated (integrity, required
 * tables, no migrations newer than this app, checksum), a `pre-restore` safety backup is taken, then every table is
 * replaced from the attached backup in ONE transaction (`defer_foreign_keys`). Nothing has to be closed or reopened,
 * every writer keeps working, and a failure rolls back completely. Columns added by newer migrations keep their
 * defaults; the FTS index is rebuilt from the restored rows.
 */
import Database from 'better-sqlite3';
import { listMigrations } from '../db/migrate';
import type { Db, SqliteHandle } from '../db/client';
import { getPlatform } from '../platform';
import { createBackupService, type BackupService, type SqliteLike } from '../importexport/backup';
import { resetSearchIndexWatermark } from '../reports/searchIndex';

export const REQUIRED_TABLES = ['_migrations', 'projects', 'tasks', 'plan_blocks', 'activity_intervals'];
/** Tables never copied by a restore (bookkeeping of the running app, FTS internals). */
const SKIP = new Set(['_migrations', 'fts_docs']);
const isFtsShadow = (t: string) => t.startsWith('fts_docs_');

export function backupService(sqlite: SqliteHandle, timeZone: string, now?: () => Date): BackupService {
  const { backups, attachments } = getPlatform().paths;
  return createBackupService({
    backupsDir: backups,
    attachmentsDir: attachments,
    getDb: () => sqlite as unknown as SqliteLike,
    openDb: (file, o) =>
      new Database(file, { readonly: o.readonly, fileMustExist: true }) as unknown as SqliteLike,
    requiredTables: REQUIRED_TABLES,
    checkSchema(db) {
      const known = new Set(listMigrations().map((m) => m.name));
      const theirs = (db.prepare('SELECT name FROM _migrations').all() as { name: string }[]).map(
        (r) => r.name,
      );
      const newer = theirs.filter((n) => !known.has(n));
      return newer.length
        ? `Backup was made by a newer Founder OS (unknown migrations: ${newer.join(', ')})`
        : undefined;
    },
    timeZone,
    ...(now ? { now } : {}),
  });
}

const q = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** Replace every table of the live DB with the backup's rows. Returns the restored table names and counts. */
export function restoreIntoLive(
  sqlite: SqliteHandle,
  db: Db,
  file: string,
): { tables: string[]; counts: Record<string, number> } {
  const tablesOf = (schema: string) =>
    (
      sqlite
        .prepare(`SELECT name FROM ${schema}.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
        .all() as { name: string }[]
    )
      .map((r) => r.name)
      .filter((t) => !SKIP.has(t) && !isFtsShadow(t));
  const colsOf = (schema: string, t: string) =>
    (sqlite.prepare(`PRAGMA ${schema}.table_info(${q(t)})`).all() as { name: string }[]).map((c) => c.name);

  sqlite.prepare('ATTACH DATABASE ? AS bak').run(file);
  try {
    const live = tablesOf('main');
    const theirs = new Set(tablesOf('bak'));
    const counts: Record<string, number> = {};
    sqlite.transaction(() => {
      sqlite.pragma('defer_foreign_keys = ON');
      for (const t of live) {
        sqlite.prepare(`DELETE FROM main.${q(t)}`).run();
        if (!theirs.has(t)) {
          counts[t] = 0;
          continue;
        }
        const bakCols = new Set(colsOf('bak', t));
        const cols = colsOf('main', t)
          .filter((c) => bakCols.has(c))
          .map(q)
          .join(', ');
        sqlite.prepare(`INSERT INTO main.${q(t)} (${cols}) SELECT ${cols} FROM bak.${q(t)}`).run();
        counts[t] = Number(
          (sqlite.prepare(`SELECT COUNT(*) AS n FROM main.${q(t)}`).get() as { n: number }).n,
        );
      }
      sqlite.prepare('DELETE FROM fts_docs').run();
    })();
    resetSearchIndexWatermark(db);
    return { tables: live, counts };
  } finally {
    sqlite.prepare('DETACH DATABASE bak').run();
  }
}
