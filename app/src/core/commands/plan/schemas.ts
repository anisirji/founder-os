import { z } from 'zod';
import { ACTORS, BLOCK_KINDS, CALENDAR_SOURCES } from '../../db/schema';
import { isoDateTime } from '../../bus/zod';

export const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

/** A plan block as returned by plan commands (row + project name + local date/times). */
export const blockSchema = z.object({
  id: z.string(),
  title: z.string(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  taskId: z.string().nullable(),
  startAt: z.string(),
  endAt: z.string(),
  kind: z.enum(BLOCK_KINDS),
  protected: z.boolean(),
  calendarSource: z.enum(CALENDAR_SOURCES),
  externalEventId: z.string().nullable(),
  publishToGoogle: z.boolean(),
  revisionId: z.string().nullable(),
  supersededBy: z.string().nullable(),
  snoozedUntil: z.string().nullable(),
  templateId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
  localDate: z.string(),
  localStart: z.string(),
  localEnd: z.string(),
});
export type BlockOut = z.infer<typeof blockSchema>;

/** One proposal entry: with `id` → move/edit that block (omitted fields stay); without → create. */
export const blockChangeSchema = z.object({
  id: z.string().optional().describe('Existing current block id to move/edit; omit to create a block'),
  title: z.string().trim().min(1).max(200).optional(),
  projectId: z.string().nullable().optional(),
  taskId: z.string().nullable().optional(),
  startAt: isoDateTime().optional().describe('UTC ISO start (required when creating)'),
  endAt: isoDateTime().optional().describe('UTC ISO end (required when creating)'),
  kind: z.enum(BLOCK_KINDS).optional(),
  protected: z.boolean().optional(),
  templateId: z.string().nullable().optional(),
});

export const scheduleChangesInput = {
  upserts: z.array(blockChangeSchema).max(200).default([]),
  deletes: z.array(z.string()).max(200).default([]).describe('Ids of current blocks to remove'),
  reason: z.string().trim().max(300).optional().describe('Why the plan changes (stored on the revision)'),
};

export const planErrorSchema = z.object({
  code: z.enum([
    'locked',
    'overlap',
    'invalid_range',
    'not_found',
    'not_current',
    'duplicate',
    'validation_error',
  ]),
  message: z.string(),
  ref: z.string(),
  otherRef: z.string().optional(),
  confirmable: z.boolean().optional(),
});

export const careerShareSchema = z.object({
  from: z.string(),
  to: z.string(),
  careerMin: z.number(),
  workMin: z.number(),
  share: z.number().nullable(),
  target: z.number(),
  belowTarget: z.boolean(),
  warning: z.string().nullable(),
});

export const applyResultSchema = z.object({
  revisionIds: z.array(z.string()),
  created: z.array(z.string()),
  moved: z.array(z.object({ fromId: z.string(), toId: z.string() })),
  deleted: z.array(z.string()),
  changeCount: z.number().int(),
});

export const revisionSchema = z.object({
  id: z.string(),
  date: z.string(),
  reason: z.string().nullable(),
  actor: z.enum(ACTORS),
  createdAt: z.string(),
});
