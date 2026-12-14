import { z } from 'zod';
import { definePreference } from '../preferences/define';

/** First-run wizard (SPEC §12.8 as amended by DECISIONS §14) has been completed or skipped. */
export const firstRunCompleted = definePreference({
  key: 'firstrun.completed',
  description: 'The first-run wizard was completed (it never shows again).',
  schema: z.boolean(),
  default: false,
});

declare module '@shared/preferences' {
  interface PreferenceMap {
    'firstrun.completed': boolean;
  }
}
