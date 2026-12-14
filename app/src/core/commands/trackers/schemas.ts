import { z } from 'zod';
import { LEAD_KINDS, LEAD_STATUSES } from '../../db/schema';
import { localDate } from '../goals/schemas';

const rowBase = {
  id: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
};

export const leadKind = z.enum(LEAD_KINDS);
export const leadStatus = z.enum(LEAD_STATUSES);

export const leadSchema = z.object({
  ...rowBase,
  name: z.string(),
  kind: leadKind,
  contact: z.string().nullable(),
  need: z.string().nullable(),
  workshopInterest: z.boolean(),
  followUpAt: z.string().nullable(),
  status: leadStatus,
  notes: z.string().nullable(),
  followUpTaskId: z.string().nullable(),
});

/** A follow-up: a local date (YYYY-MM-DD, at `trackers.follow_up_time`) or an ISO date-time. */
export const followUpInput = z
  .string()
  .refine(
    (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) || (/^\d{4}-\d{2}-\d{2}T/.test(s) && !Number.isNaN(Date.parse(s))),
    'Use a YYYY-MM-DD date or an ISO date-time',
  );

export { localDate };

/** Leads that need no more follow-ups. (Job applications moved to commands/jobsearch, DECISIONS §28.) */
export const CLOSED_LEAD_STATUSES = new Set<string>(['enrolled', 'lost']);

export const leadFollowUpTitle = (name: string) => `Follow up with lead: ${name}`;
