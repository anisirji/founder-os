import { count } from 'drizzle-orm';
import type { Db } from './client';
import { preferences, projects } from './schema';
import { newId } from './ids';
import { preferenceRegistry } from '../preferences/registry';
import { planProjects, readOwnerSeed, type SeedProject } from '../importexport/seed';

/**
 * Generic starter projects (DECISIONS §6, made generic for the public build). Colours carry meaning: warm gold =
 * career; one distinct hue per other project (the UI palette maps these hexes to slots, ui/lib/projectRefs.ts).
 * An owner seed folder that defines projects replaces this list (see `seedDefaults`).
 */
export const DEFAULT_PROJECTS: readonly SeedProject[] = [
  { name: 'Career', area: 'career', color: '#E0A84F' },
  { name: 'Side project', area: 'business', color: '#4FB3A9' },
  { name: 'Client work', area: 'business', color: '#9B7FE0' },
  { name: 'Learning', area: 'business', color: '#E06B5F' },
  { name: 'Personal', area: 'business', color: '#E58A3C' },
];

/**
 * Idempotent first-run seed (system bookkeeping — not change-logged, so ⌘Z never "undoes" it):
 * - projects only if the projects table has never had a row: the owner seed's `create_project` operations when
 *   `seedDir` (`<userData>/seed/`) holds a plan file that defines projects, else `DEFAULT_PROJECTS`
 * - every registered preference key that has no row yet (`profile.name` from the owner seed's profile.json)
 * An existing database is never changed beyond adding missing preference rows.
 */
export function seedDefaults(
  db: Db,
  now: Date = new Date(),
  opts: { seedDir?: string | null; detectTimezone?: boolean } = {},
): { projects: number; preferences: number } {
  const ts = now.toISOString();
  const owner = readOwnerSeed(opts.seedDir);
  const ownerProjects = owner ? planProjects(owner.planText) : [];
  const starter = ownerProjects.length ? ownerProjects : DEFAULT_PROJECTS;
  const prefOverrides: Record<string, unknown> = owner?.profileName
    ? { 'profile.name': owner.profileName }
    : {};
  let seededProjects = 0;
  let seededPrefs = 0;
  db.transaction((tx) => {
    const existing = tx.select({ n: count() }).from(projects).get()?.n ?? 0;
    // A brand-new database starts in this computer's time zone (the registered default is only a fallback).
    const systemTz = opts.detectTimezone && existing === 0 ? systemTimeZone() : null;
    if (systemTz) prefOverrides['work.timezone'] = systemTz;
    if (existing === 0) {
      for (const p of starter) {
        tx.insert(projects)
          .values({ id: newId(), createdAt: ts, updatedAt: ts, name: p.name, area: p.area, color: p.color })
          .run();
        seededProjects++;
      }
    }
    const have = new Set(
      tx
        .select({ key: preferences.key })
        .from(preferences)
        .all()
        .map((r) => r.key),
    );
    for (const [key, def] of preferenceRegistry()) {
      if (have.has(key)) continue;
      tx.insert(preferences)
        .values({
          id: newId(),
          createdAt: ts,
          updatedAt: ts,
          key,
          value: key in prefOverrides ? prefOverrides[key] : def.default,
          source: 'user',
          accepted: true,
        })
        .run();
      seededPrefs++;
    }
  });
  return { projects: seededProjects, preferences: seededPrefs };
}

/** This computer's IANA time zone, or null when the runtime cannot tell. */
export function systemTimeZone(): string | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz && tz !== 'Etc/Unknown' ? tz : null;
  } catch {
    return null;
  }
}
