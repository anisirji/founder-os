import type { AnyPreference } from './define';

/**
 * Auto-discovery of known preferences: any `src/core/**\/*.prefs.ts` exporting
 * `definePreference(...)` values (named exports; every export that looks like a preference is used).
 */
const modules = import.meta.glob<Record<string, unknown>>('../**/*.prefs.ts', { eager: true });

let cache: Map<string, AnyPreference> | undefined;

export function preferenceRegistry(): Map<string, AnyPreference> {
  if (cache) return cache;
  const map = new Map<string, AnyPreference>();
  for (const [path, mod] of Object.entries(modules)) {
    for (const value of Object.values(mod)) {
      if (!value || typeof value !== 'object' || !('key' in value) || !('schema' in value)) continue;
      const def = value as AnyPreference;
      if (map.has(def.key)) throw new Error(`Duplicate preference key ${def.key} (${path})`);
      map.set(def.key, def);
    }
  }
  cache = map;
  return map;
}
