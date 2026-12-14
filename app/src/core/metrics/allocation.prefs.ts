import { z } from 'zod';
import { definePreference } from '../preferences/define';

/** DECISIONS §23: the career/business split target (career share of recorded work), configurable. */
export const careerTarget = definePreference({
  key: 'allocation.career_target',
  description: 'Target career share of recorded work time (0–1). The default day template should reach it.',
  schema: z.number().min(0).max(1),
  default: 0.6,
});

declare module '@shared/preferences' {
  interface PreferenceMap {
    'allocation.career_target': number;
  }
}
