import { z } from 'zod';
import { definePreference } from '../preferences/define';

/** DECISIONS §7: the OAuth Desktop client ID is a setting; the secret lives in safeStorage (google.client_secret). */
export const googleClientId = definePreference({
  key: 'google.client_id',
  description: 'Google OAuth Desktop client ID for Calendar sync (empty = not configured).',
  schema: z.string().max(300),
  default: '',
});

/** DECISIONS §23: all-day Google events are skipped by default; "block" imports them as busy (protected) blocks. */
export const googleAllDay = definePreference({
  key: 'google.all_day',
  description: 'All-day Google events: skip them, or import them as busy blocks.',
  schema: z.enum(['skip', 'block']),
  default: 'skip',
});

declare module '@shared/preferences' {
  interface PreferenceMap {
    'google.client_id': string;
    'google.all_day': 'skip' | 'block';
  }
}
