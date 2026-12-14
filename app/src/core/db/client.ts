import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema';
import { runMigrations } from './migrate';

export type Schema = typeof schema;
/** Drizzle database (or transaction) handle. Synchronous (better-sqlite3). */
export type Db = BetterSQLite3Database<Schema>;
export type SqliteHandle = Database.Database;

export interface OpenDbResult {
  db: Db;
  sqlite: SqliteHandle;
  appliedMigrations: string[];
}

/**
 * Opens (or creates) the SQLite database, applies pragmas and runs pending migrations.
 * Pass ':memory:' for an in-memory database (tests).
 */
export function openDatabase(file: string): OpenDbResult {
  const sqlite = new Database(file);
  if (file !== ':memory:') sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('synchronous = NORMAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  const appliedMigrations = runMigrations(sqlite);
  const db = drizzle(sqlite, { schema });
  return { db, sqlite, appliedMigrations };
}
