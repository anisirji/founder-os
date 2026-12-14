import type Database from 'better-sqlite3';

/**
 * Migrations are plain SQL files in ./migrations named `YYYYMMDDHHmm_<domain>_<slug>.sql`.
 * They are applied once each, in file-name order, inside a transaction, and recorded in `_migrations`.
 * There is deliberately no shared journal file, so parallel branches can add migrations without conflicts.
 */
const files = import.meta.glob<string>('./migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
});

export interface Migration {
  name: string;
  sql: string;
}

export function listMigrations(): Migration[] {
  return Object.entries(files)
    .map(([path, sql]) => ({
      name: path
        .split('/')
        .pop()!
        .replace(/\.sql$/, ''),
      sql,
    }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export function runMigrations(
  sqlite: Database.Database,
  migrations: Migration[] = listMigrations(),
): string[] {
  sqlite.exec(
    `CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)`,
  );
  const applied = new Set(
    (sqlite.prepare('SELECT name FROM _migrations').all() as { name: string }[]).map((r) => r.name),
  );
  const insert = sqlite.prepare('INSERT INTO _migrations (name, applied_at) VALUES (?, ?)');
  const ran: string[] = [];
  for (const m of migrations) {
    if (applied.has(m.name)) continue;
    sqlite.transaction(() => {
      sqlite.exec(m.sql);
      insert.run(m.name, new Date().toISOString());
    })();
    ran.push(m.name);
  }
  return ran;
}
