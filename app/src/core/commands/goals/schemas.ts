import { z } from 'zod';
import { GOAL_KINDS, GOAL_STATUSES, TASK_STATUSES } from '../../db/schema';

export const goalStatus = z.enum(GOAL_STATUSES);
export const localDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, 'Not a real date');
export const weeklyCommit = z.number().int('Use whole minutes').min(0, 'Must be 0 or more');

const rowBase = {
  id: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
};

export const goalSchema = z.object({
  ...rowBase,
  title: z.string(),
  projectId: z.string().nullable(),
  outcomeDefinition: z.string().nullable(),
  kind: z.enum(GOAL_KINDS),
  targetValue: z.number().nullable(),
  currentValue: z.number(),
  unit: z.string().nullable(),
  deadline: z.string().nullable(),
  weeklyCommitMinutes: z.number().int().nullable(),
  status: goalStatus,
});

export const indicatorSchema = z.object({
  ...rowBase,
  goalId: z.string(),
  name: z.string(),
  weeklyTarget: z.number().nullable(),
});

export const progressSchema = z.object({
  ...rowBase,
  goalId: z.string(),
  date: z.string(),
  valueDelta: z.number(),
  note: z.string().nullable(),
  evidenceRef: z.string().nullable(),
  indicatorId: z.string().nullable(),
});

export const goalWithIndicatorsSchema = goalSchema.extend({ indicators: z.array(indicatorSchema) });

export const indicatorInput = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
  weeklyTarget: z.number().min(0, 'Must be 0 or more'),
});

/** Card view of a goal: result, indicators this week, effort vs weekly commit, open tasks. */
export const goalSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  projectId: z.string().nullable(),
  kind: z.enum(GOAL_KINDS),
  status: goalStatus,
  outcomeDefinition: z.string().nullable(),
  unit: z.string().nullable(),
  deadline: z.string().nullable(),
  currentValue: z.number(),
  targetValue: z.number().nullable(),
  ratio: z.number().nullable(),
  done: z.boolean(),
  weeklyCommitMinutes: z.number(),
  effortMinutes: z.number(),
  indicators: z.array(
    z.object({ id: z.string(), name: z.string(), weeklyTarget: z.number(), thisWeek: z.number() }),
  ),
  openTasks: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      estimateMin: z.number().nullable(),
      status: z.enum(TASK_STATUSES),
      dueAt: z.string().nullable(),
    }),
  ),
  weekStart: z.string(),
  weekEnd: z.string(),
});
