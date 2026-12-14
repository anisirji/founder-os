import { eq, isNull } from 'drizzle-orm';
import type { PreferenceKey, PreferenceMap } from '@shared/preferences';
import type { Db } from '../db/client';
import { preferences } from '../db/schema';
import { preferenceRegistry } from './registry';

/** Typed read of one preference (stored value if valid, otherwise the registered default). */
export function getPreference<K extends PreferenceKey>(db: Db, key: K): PreferenceMap[K] {
  const row = db.select().from(preferences).where(eq(preferences.key, key)).get();
  const def = preferenceRegistry().get(key);
  if (row && !row.deletedAt && row.accepted) {
    if (!def) return row.value as PreferenceMap[K];
    const parsed = def.schema.safeParse(row.value);
    if (parsed.success) return parsed.data as PreferenceMap[K];
  }
  return def?.default as PreferenceMap[K];
}

/** All accepted preferences merged over registered defaults. */
export function getAllPreferences(db: Db): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, def] of preferenceRegistry()) out[key] = def.default;
  const rows = db.select().from(preferences).where(isNull(preferences.deletedAt)).all();
  for (const row of rows) {
    if (!row.accepted) continue;
    const def = preferenceRegistry().get(row.key);
    if (!def) out[row.key] = row.value;
    else {
      const parsed = def.schema.safeParse(row.value);
      if (parsed.success) out[row.key] = parsed.data;
    }
  }
  return out;
}
