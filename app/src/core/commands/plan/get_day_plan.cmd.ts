import { and, asc, gt, isNotNull, lt, or } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { planBlocks } from '../../db/schema';
import { addLocalDays, localDateOf, localDayRange } from '../../logic';
import { blockOut, currentBlocksIn, projectInfo, timezoneOf } from '../../plan/blocks';
import { shareOf } from '../../plan/share';
import { getPreference } from '../../preferences/read';
import { blockSchema, careerShareSchema, localDate } from './schemas';

/**
 * The current plan for one local day (or `days` consecutive days, for week/month views), optionally with
 * superseded versions ("Show original plan") and removed blocks. Plus totals and the planned career share.
 */
const command = defineCommand({
  name: 'get_day_plan',
  description:
    'Get the current plan blocks for a local date (default today), with totals and the planned career share. Superseded (original) versions on request.',
  input: z.object({
    date: localDate.optional().describe('Local date YYYY-MM-DD (default today)'),
    days: z.number().int().min(1).max(42).default(1),
    includeSuperseded: z.boolean().default(false),
    includeDeleted: z.boolean().default(false),
  }),
  output: z.object({
    date: z.string(),
    days: z.number().int(),
    timezone: z.string(),
    from: z.string(),
    to: z.string(),
    blocks: z.array(blockSchema),
    superseded: z.array(blockSchema),
    deleted: z.array(blockSchema),
    totals: z.object({ plannedWorkMin: z.number(), careerMin: z.number(), breakMin: z.number() }),
    careerShare: careerShareSchema,
  }),
  mutates: false,
  exposeToAi: true,
  exposeToMcp: true,
  run(ctx, input) {
    const tz = timezoneOf(ctx.db);
    const date = input.date ?? localDateOf(ctx.nowIso, tz);
    const from = localDayRange(date, tz).start_at;
    const to = localDayRange(addLocalDays(date, input.days - 1), tz).end_at;
    const names = projectInfo(ctx.db);
    const current = currentBlocksIn(ctx.db, from, to);
    const history =
      input.includeSuperseded || input.includeDeleted
        ? ctx.db
            .select()
            .from(planBlocks)
            .where(
              and(
                lt(planBlocks.startAt, to),
                gt(planBlocks.endAt, from),
                or(isNotNull(planBlocks.supersededBy), isNotNull(planBlocks.deletedAt)),
              ),
            )
            .orderBy(asc(planBlocks.startAt), asc(planBlocks.id))
            .all()
        : [];
    const superseded = input.includeSuperseded ? history.filter((b) => b.supersededBy && !b.deletedAt) : [];
    const deleted = input.includeDeleted ? history.filter((b) => b.deletedAt) : [];

    const share = shareOf(
      current.map((b) => ({ start_at: b.startAt, end_at: b.endAt, kind: b.kind, project_id: b.projectId })),
      (id) => (id ? (names.get(id)?.area ?? null) : null),
      { from, to },
      getPreference(ctx.db, 'allocation.career_target'),
    );
    const breakMin = current
      .filter((b) => b.kind === 'break')
      .reduce((m, b) => m + (Date.parse(b.endAt) - Date.parse(b.startAt)) / 60000, 0);
    return {
      date,
      days: input.days,
      timezone: tz,
      from,
      to,
      blocks: current.map((b) => blockOut(b, tz, names)),
      superseded: superseded.map((b) => blockOut(b, tz, names)),
      deleted: deleted.map((b) => blockOut(b, tz, names)),
      totals: { plannedWorkMin: share.workMin, careerMin: share.careerMin, breakMin },
      careerShare: share,
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_day_plan: typeof command;
  }
}
