import { getTableName, is } from 'drizzle-orm';
import { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { tables as coreTables } from './schema';

/**
 * Every Drizzle table known to the app: the core tables in schema.ts plus any table exported from
 * `src/core/db/tables/<domain>.ts` (auto-discovered, so a domain can add a table without editing schema.ts).
 * Used by undo (entity name → table) and by the schema drift test.
 */
const extra = import.meta.glob<Record<string, unknown>>('./tables/*.ts', { eager: true });

let cache: Map<string, SQLiteTable> | undefined;

export function allTables(): Map<string, SQLiteTable> {
  if (cache) return cache;
  const map = new Map<string, SQLiteTable>();
  for (const t of Object.values(coreTables)) map.set(getTableName(t), t);
  for (const [path, mod] of Object.entries(extra)) {
    for (const value of Object.values(mod)) {
      if (!is(value, SQLiteTable)) continue;
      const name = getTableName(value);
      if (map.has(name) && map.get(name) !== value) throw new Error(`Duplicate table ${name} (${path})`);
      map.set(name, value);
    }
  }
  cache = map;
  return map;
}

export function tableByName(name: string): SQLiteTable | undefined {
  return allTables().get(name);
}
