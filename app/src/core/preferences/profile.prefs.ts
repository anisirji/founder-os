import { z } from 'zod';
import { definePreference } from './define';

/**
 * What Founder OS calls you (Home greeting, AI prompts). Empty = no name ("Good morning.").
 * Seeded from `<userData>/seed/profile.json` (`{ "name": "…" }`) when that file exists, otherwise set in
 * first run or Settings → Profile.
 */
export const profileName = definePreference({
  key: 'profile.name',
  description: 'Your first name, used in the Home greeting and by the AI.',
  schema: z.string().max(60),
  default: '',
});

declare module '@shared/preferences' {
  interface PreferenceMap {
    'profile.name': string;
  }
}
