import { z } from 'zod';
import type { Db } from '../../db/client';
import { CHECKIN_STATUSES } from '../../db/schema';
import { prefillFor, type CheckinRow } from '../../checkins/ops';

const plannedBlock = z.object({
  id: z.string(),
  title: z.string(),
  projectId: z.string().nullable(),
  taskId: z.string().nullable(),
  kind: z.enum(['fixed', 'flexible', 'break', 'meeting']),
  minutes: z.number(),
});

/** A check-in with its pre-fill (SPEC §5.2): planned block, timer minutes, untracked minutes. */
export const checkinViewSchema = z.object({
  id: z.string(),
  dueAt: z.string(),
  periodStart: z.string(),
  periodEnd: z.string(),
  status: z.enum(CHECKIN_STATUSES),
  catchUp: z.boolean(),
  needsInterpretation: z.boolean(),
  /** the planned block with most minutes in the period (null = nothing planned) */
  planned: plannedBlock.nullable(),
  plannedBlocks: z.array(plannedBlock),
  periodMin: z.number(),
  timerMin: z.number(),
  confirmedMin: z.number(),
  recordedMin: z.number(),
  untrackedMin: z.number(),
});

export function checkinView(db: Db, c: CheckinRow, now: Date): z.input<typeof checkinViewSchema> {
  const p = prefillFor(db, { start_at: c.periodStart, end_at: c.periodEnd }, now);
  const blocks = p.planned_blocks.map((b) => ({
    id: b.id,
    title: b.title,
    projectId: b.project_id,
    taskId: b.task_id,
    kind: b.kind,
    minutes: Math.round(b.minutes),
  }));
  const work = blocks.filter((b) => b.kind !== 'break');
  const planned = [...(work.length ? work : blocks)].sort((a, b) => b.minutes - a.minutes)[0] ?? null;
  return {
    id: c.id,
    dueAt: c.dueAt,
    periodStart: c.periodStart,
    periodEnd: c.periodEnd,
    status: c.status,
    catchUp: c.catchUp,
    needsInterpretation: c.needsInterpretation,
    planned,
    plannedBlocks: blocks,
    periodMin: Math.round(p.period_minutes),
    timerMin: Math.round(p.timer_minutes),
    confirmedMin: Math.round(p.confirmed_minutes),
    recordedMin: Math.round(p.recorded_minutes),
    untrackedMin: Math.round(p.untracked_minutes),
  };
}
