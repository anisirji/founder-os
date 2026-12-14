import { z } from 'zod';
import { definePreference } from '../preferences/define';

export const blockReminders = definePreference({
  key: 'reminders.blocks',
  description: 'Block reminders: 5 minutes before a planned block starts and when it ends.',
  schema: z.boolean(),
  default: true,
});

export const idleMinutes = definePreference({
  key: 'tracking.idle_minutes',
  description:
    'Nudge when the Mac is idle this long while a timer runs (0 = off). Nothing is changed automatically.',
  schema: z.number().int().min(0).max(240),
  default: 15,
});

declare module '@shared/preferences' {
  interface PreferenceMap {
    'reminders.blocks': boolean;
    'tracking.idle_minutes': number;
  }
}
