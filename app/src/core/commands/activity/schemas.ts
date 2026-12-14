import { z } from 'zod';
import { ACTIVITY_SOURCES } from '../../db/schema';

export const intervalSchema = z.object({
  id: z.string(),
  startAt: z.string(),
  endAt: z.string(),
  projectId: z.string().nullable(),
  taskId: z.string().nullable(),
  label: z.string().nullable(),
  source: z.enum(ACTIVITY_SOURCES),
  isWork: z.boolean(),
  checkinId: z.string().nullable(),
  sessionId: z.string().nullable(),
  /** the linked check-in's words (raw text, else "what are you doing"), for the Timeline drawer */
  checkinText: z.string().nullable(),
  /** true for the live part of a running timer (not stored yet; id `provisional:<sessionId>`) */
  provisional: z.boolean(),
});

const range = z.object({ startAt: z.string(), endAt: z.string() });

export const trimSchema = z.object({
  intervalId: z.string(),
  source: z.enum(ACTIVITY_SOURCES),
  kind: z.enum(['trim_start', 'trim_end', 'split', 'remove']),
  before: range,
  after: z.array(range),
  createdIds: z.array(z.string()),
});

export function trimOut(t: {
  interval_id: string;
  source: (typeof ACTIVITY_SOURCES)[number];
  kind: 'trim_start' | 'trim_end' | 'split' | 'remove';
  before: { start_at: string; end_at: string };
  after: { start_at: string; end_at: string }[];
  created_ids: string[];
}): z.input<typeof trimSchema> {
  return {
    intervalId: t.interval_id,
    source: t.source,
    kind: t.kind,
    before: { startAt: t.before.start_at, endAt: t.before.end_at },
    after: t.after.map((r) => ({ startAt: r.start_at, endAt: r.end_at })),
    createdIds: t.created_ids,
  };
}
