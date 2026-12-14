import { z } from 'zod';
import { TASK_STATUSES } from '../../db/schema';

export const taskStatus = z.enum(TASK_STATUSES);

/** Output shape of a task row (shared by task commands). */
export const taskSchema = z.object({
  id: z.string(),
  title: z.string(),
  nextAction: z.string().nullable(),
  doneWhen: z.string().nullable(),
  projectId: z.string().nullable(),
  goalId: z.string().nullable(),
  estimateMin: z.number().int().nullable(),
  priority: z.number().int(),
  dueAt: z.string().nullable(),
  status: taskStatus,
  blocked: z.boolean(),
  sourceInboxId: z.string().nullable(),
  sourceImportId: z.string().nullable(),
  completedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});

/** UTC ISO date-time (any offset accepted; stored normalised to UTC by the commands). */
export const isoInstant = z
  .string()
  .refine((s) => /^\d{4}-\d{2}-\d{2}T/.test(s) && !Number.isNaN(Date.parse(s)), 'Use an ISO date-time');

export const toUtcIso = (s: string | null | undefined) => (s ? new Date(s).toISOString() : s);

export const priority = z.number().int().min(1).max(4);
export const estimate = z
  .number()
  .int()
  .min(1)
  .max(24 * 60);
