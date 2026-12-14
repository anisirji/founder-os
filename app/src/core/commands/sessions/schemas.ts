import { z } from 'zod';

/** A session row as returned by the sessions commands. */
export const sessionSchema = z.object({
  id: z.string(),
  taskId: z.string().nullable(),
  projectId: z.string().nullable(),
  label: z.string().nullable(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  pausedMs: z.number().int(),
  pausedAt: z.string().nullable(),
  resumedAt: z.string().nullable(),
  state: z.enum(['running', 'paused', 'stopped']),
});

export const startInput = z.object({
  taskId: z.string().min(1).optional(),
  projectId: z.string().min(1).optional(),
  /** free label when there is no task, e.g. a plan block title */
  label: z.string().max(200).optional(),
});

export function sessionOut(s: z.input<typeof sessionSchema> & Record<string, unknown>) {
  return {
    id: s.id,
    taskId: s.taskId,
    projectId: s.projectId,
    label: s.label,
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    pausedMs: s.pausedMs,
    pausedAt: s.pausedAt,
    resumedAt: s.resumedAt,
    state: s.state,
  };
}
