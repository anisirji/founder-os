import { z } from 'zod';
import { definePreference } from '../preferences/define';

/** DECISIONS §20: tracker rows feed goal indicators (applications, interviews, enrolments) automatically. */
export const trackersAutoLog = definePreference({
  key: 'trackers.auto_log',
  description:
    'Log goal progress automatically from the job and lead trackers (applications, interviews, enrolments).',
  schema: z.boolean(),
  default: true,
});

/** Local time of day used when a follow-up is given as a date only. */
export const trackersFollowUpTime = definePreference({
  key: 'trackers.follow_up_time',
  description: 'Local time (HH:MM) used for follow-up tasks when only a date is given.',
  schema: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  default: '10:00',
});

declare module '@shared/preferences' {
  interface PreferenceMap {
    'trackers.auto_log': boolean;
    'trackers.follow_up_time': string;
  }
}
