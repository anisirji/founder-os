import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { ACTIVITY_SOURCES, changeLog, checkins } from '../../db/schema';
import { intervalsOverlapping, isoInstant } from '../../activity/rows';
import { activeSession, provisionalInterval } from '../../sessions/ops';
import { intervalSchema } from './schemas';

/**
 * Recorded activity overlapping [from, to) for the Timeline's recorded lane and reports. Includes the live
 * part of a running timer as a provisional `timer` interval unless `includeProvisional` is false.
 * `withChanges` adds the change-log entries of the returned intervals (Timeline details drawer).
 */
const changeSchema = z.object({
  entityId: z.string(),
  at: z.string(),
  actor: z.string(),
  command: z.string(),
});

const command = defineCommand({
  name: 'list_activity',
  description:
    'List recorded activity intervals overlapping a time range (timer, confirmed, suggested, unknown).',
  input: z
    .object({
      from: isoInstant(),
      to: isoInstant(),
      sources: z.array(z.enum(ACTIVITY_SOURCES)).optional(),
      includeProvisional: z.boolean().default(true),
      withChanges: z.boolean().default(false),
    })
    .refine((v) => Date.parse(v.to) > Date.parse(v.from), { message: 'to must be after from', path: ['to'] }),
  output: z.object({ intervals: z.array(intervalSchema), changes: z.array(changeSchema).optional() }),
  mutates: false,
  exposeToAi: true,
  run(ctx, input) {
    const rows = intervalsOverlapping(ctx.db, input.from, input.to).map((r) => ({
      id: r.id,
      startAt: r.startAt,
      endAt: r.endAt,
      projectId: r.projectId,
      taskId: r.taskId,
      label: r.label,
      source: r.source,
      isWork: r.isWork,
      checkinId: r.checkinId,
      sessionId: r.sessionId,
      checkinText: null as string | null,
      provisional: false,
    }));
    const checkinIds = [...new Set(rows.map((r) => r.checkinId).filter((x): x is string => !!x))];
    if (checkinIds.length) {
      const texts = new Map(
        ctx.db
          .select({ id: checkins.id, rawText: checkins.rawText, doingText: checkins.doingText })
          .from(checkins)
          .where(inArray(checkins.id, checkinIds))
          .all()
          .map((c) => [c.id, c.rawText ?? c.doingText ?? null]),
      );
      for (const r of rows) if (r.checkinId) r.checkinText = texts.get(r.checkinId) ?? null;
    }
    if (input.includeProvisional) {
      const p = provisionalInterval(ctx.db, activeSession(ctx.db), ctx.now);
      if (p && Date.parse(p.start_at) < Date.parse(input.to) && Date.parse(p.end_at) > Date.parse(input.from))
        rows.push({
          id: p.id,
          startAt: p.start_at,
          endAt: p.end_at,
          projectId: p.project_id,
          taskId: p.task_id ?? null,
          label: p.label ?? null,
          source: 'timer',
          isWork: true,
          checkinId: null,
          sessionId: p.session_id ?? null,
          checkinText: null,
          provisional: true,
        });
    }
    const filtered = input.sources ? rows.filter((r) => input.sources!.includes(r.source)) : rows;
    filtered.sort((a, b) => a.startAt.localeCompare(b.startAt) || a.id.localeCompare(b.id));
    if (!input.withChanges) return { intervals: filtered };
    const ids = filtered.filter((r) => !r.provisional).map((r) => r.id);
    const changes = ids.length
      ? ctx.db
          .select({
            entityId: changeLog.entityId,
            at: changeLog.at,
            actor: changeLog.actor,
            command: changeLog.command,
          })
          .from(changeLog)
          .where(and(eq(changeLog.entity, 'activity_intervals'), inArray(changeLog.entityId, ids)))
          .orderBy(asc(changeLog.id))
          .all()
      : [];
    return { intervals: filtered, changes };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_activity: typeof command;
  }
}
