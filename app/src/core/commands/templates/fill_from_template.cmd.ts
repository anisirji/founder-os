import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { localDateOf, localDayRange } from '../../logic';
import { timezoneOf } from '../../plan/blocks';
import { applySchedule } from '../../plan/schedule';
import { weekCareerShare } from '../../plan/share';
import { buildTemplateFill, fillDates } from '../../plan/templates';
import { applyResultSchema, careerShareSchema, localDate } from '../plan/schemas';

/**
 * "Fill my day / Fill my week" (DECISIONS §19): flexible blocks from the day templates + project map,
 * applied through the same apply path as apply_schedule (one revision per day, one undo). Free time only —
 * existing blocks and meetings are kept. Returns the planned career share of the week vs
 * `allocation.career_target` (warning when below). The UI previews with propose_schedule first.
 */
const command = defineCommand({
  name: 'fill_from_template',
  description:
    "Fill a day (or its whole week) with flexible blocks from the day templates and the weekly project map; returns the week's planned career share vs the target.",
  input: z.object({
    date: localDate.optional().describe('Local date YYYY-MM-DD (default today)'),
    scope: z.enum(['day', 'week']).default('day'),
  }),
  output: applyResultSchema.extend({
    careerShare: careerShareSchema,
    skipped: z.array(z.object({ date: z.string(), title: z.string(), reason: z.string() })),
  }),
  mutates: true,
  exposeToAi: true,
  confirm: 'always',
  run(ctx, input) {
    const tz = timezoneOf(ctx.db);
    const date = input.date ?? localDateOf(ctx.nowIso, tz);
    const fill = buildTemplateFill(ctx.db, fillDates(date, input.scope, tz), ctx.now);
    const res = fill.upserts.length
      ? applySchedule(
          ctx,
          { upserts: fill.upserts, deletes: [] },
          {
            reason:
              input.scope === 'week' ? `Fill week of ${date} from template` : `Fill ${date} from template`,
          },
        )
      : { revisionIds: [], created: [], moved: [], deleted: [], changeCount: 0 };
    return {
      ...res,
      careerShare: weekCareerShare(ctx.db, localDayRange(date, tz).start_at),
      skipped: fill.skipped,
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    fill_from_template: typeof command;
  }
}
