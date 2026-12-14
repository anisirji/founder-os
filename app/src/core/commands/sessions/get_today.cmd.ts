import { and, eq, gte, inArray, isNull, lt, or } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { computeRangeMetrics, localDateOf, localDayRange } from '../../logic';
import { projects, tasks } from '../../db/schema';
import { blocksOverlapping, intervalsOverlapping, toLogicBlock, toLogicInterval } from '../../activity/rows';
import { getPreference } from '../../preferences/read';
import { activeSession, provisionalInterval } from '../../sessions/ops';

const blockSchema = z.object({
  id: z.string(),
  title: z.string(),
  startAt: z.string(),
  endAt: z.string(),
  projectId: z.string().nullable(),
  taskId: z.string().nullable(),
  kind: z.enum(['fixed', 'flexible', 'break', 'meeting']),
  minutes: z.number().int(),
});

const MAX_OUTCOMES = 3;

/**
 * Data for the Today page that the tracking domain can compute locally: the current and next plan block,
 * up to 3 outcomes (tasks due today or priority 1, plus those completed today) and a fallback stats line
 * computed with the logic library's §9 metrics for today so far (the reports domain's `get_time_report`
 * is preferred by the UI when it exists).
 */
const command = defineCommand({
  name: 'get_today',
  description: "Today's current and next plan block, top 3 outcomes and today's tracking stats so far.",
  input: z.object({}),
  output: z.object({
    now: z.string(),
    date: z.string(),
    timezone: z.string(),
    /** local day as a UTC range */
    dayStart: z.string(),
    dayEnd: z.string(),
    currentBlock: blockSchema.nullable(),
    nextBlock: blockSchema.nullable(),
    outcomes: z.array(
      z.object({ id: z.string(), title: z.string(), projectId: z.string().nullable(), done: z.boolean() }),
    ),
    stats: z.object({
      planMatch: z.number().nullable(),
      coverage: z.number().nullable(),
      careerShare: z.number().nullable(),
      untrackedMin: z.number(),
      plannedMin: z.number(),
      recordedMin: z.number(),
    }),
  }),
  mutates: false,
  exposeToAi: true,
  run(ctx) {
    const tz = getPreference(ctx.db, 'work.timezone');
    const date = localDateOf(ctx.nowIso, tz);
    const day = localDayRange(date, tz);
    const nowMs = ctx.now.getTime();
    const blocks = blocksOverlapping(ctx.db, day.start_at, day.end_at).sort((a, b) =>
      a.startAt.localeCompare(b.startAt),
    );
    const ref = (b: (typeof blocks)[number] | undefined) =>
      b
        ? {
            id: b.id,
            title: b.title,
            startAt: b.startAt,
            endAt: b.endAt,
            projectId: b.projectId,
            taskId: b.taskId,
            kind: b.kind,
            minutes: Math.round((Date.parse(b.endAt) - Date.parse(b.startAt)) / 60_000),
          }
        : null;
    const current = blocks.find(
      (b) => b.kind !== 'break' && Date.parse(b.startAt) <= nowMs && nowMs < Date.parse(b.endAt),
    );
    const next = blocks.find((b) => b.kind !== 'break' && Date.parse(b.startAt) > nowMs);

    const live = and(isNull(tasks.deletedAt), inArray(tasks.status, ['todo', 'doing']));
    const candidates = ctx.db
      .select()
      .from(tasks)
      .where(
        or(
          and(
            live,
            or(eq(tasks.priority, 1), and(gte(tasks.dueAt, day.start_at), lt(tasks.dueAt, day.end_at))),
          ),
          and(
            isNull(tasks.deletedAt),
            eq(tasks.status, 'done'),
            gte(tasks.completedAt, day.start_at),
            lt(tasks.completedAt, day.end_at),
          ),
        ),
      )
      .all()
      .sort(
        (a, b) =>
          a.priority - b.priority ||
          (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9') ||
          a.createdAt.localeCompare(b.createdAt) ||
          a.id.localeCompare(b.id),
      )
      .slice(0, MAX_OUTCOMES);

    const range = { start_at: day.start_at, end_at: ctx.nowIso };
    const intervals = intervalsOverlapping(ctx.db, day.start_at, ctx.nowIso).map(toLogicInterval);
    const prov = provisionalInterval(ctx.db, activeSession(ctx.db), ctx.now);
    if (prov) intervals.push(prov);
    const m = computeRangeMetrics(range, {
      intervals,
      blocks: blocks.map(toLogicBlock),
      projects: ctx.db
        .select()
        .from(projects)
        .where(isNull(projects.deletedAt))
        .all()
        .map((p) => ({ id: p.id, name: p.name, area: p.area })),
    });

    return {
      now: ctx.nowIso,
      date,
      timezone: tz,
      dayStart: day.start_at,
      dayEnd: day.end_at,
      currentBlock: ref(current),
      nextBlock: ref(next),
      outcomes: candidates.map((t) => ({
        id: t.id,
        title: t.title,
        projectId: t.projectId,
        done: t.status === 'done',
      })),
      stats: {
        planMatch: m.plan_match.plan_match,
        coverage: m.coverage.coverage,
        careerShare: m.career_share.career_share,
        untrackedMin: Math.round(m.untracked.untracked_minutes),
        plannedMin: Math.round(m.coverage.planned_work_minutes),
        recordedMin: Math.round(m.career_share.total_work_minutes),
      },
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_today: typeof command;
  }
}
