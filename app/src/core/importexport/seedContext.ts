import type { Ctx } from '../bus/types';
import { getPlatform } from '../platform';
import { getPreference } from '../preferences/read';
import { loadSeed, type SeedBundle } from './seed';

/** The seed this context offers: `<userData>/seed/` when present, else the bundled example moved to this week. */
export function currentSeed(ctx: Pick<Ctx, 'db' | 'now'>): SeedBundle {
  let userData: string | null;
  try {
    userData = getPlatform().paths.userData;
  } catch {
    userData = null;
  }
  return loadSeed({ userData, now: ctx.now, timeZone: getPreference(ctx.db, 'work.timezone') });
}
