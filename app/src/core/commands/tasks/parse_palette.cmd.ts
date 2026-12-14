import { isNull } from 'drizzle-orm';
import { z } from 'zod';
import { camelizeKeys } from '../../adapters/case';
import { defineCommand } from '../../bus/types';
import { goalIndicators, goals, projects, tasks } from '../../db/schema';
import { toLogicGoal, toLogicIndicator, toLogicTask } from '../../goals/rows';
import { timezoneOf } from '../../goals/summary';
import { isFallback, parsePalette } from '../../logic';

const command = defineCommand({
  name: 'parse_palette',
  description:
    'Parse ⌘K / quick-add text locally ("add task fix login 90m Learning tomorrow 5pm") into a command name and camelCase input, or a fallback for the AI.',
  input: z.object({ text: z.string().max(2000) }),
  output: z.object({
    kind: z.enum(['command', 'fallback']),
    command: z.string().nullable(),
    input: z.record(z.string(), z.unknown()).nullable(),
    reason: z.string().nullable(),
    candidates: z.array(z.string()),
  }),
  mutates: false,
  exposeToAi: false,
  run(ctx, input) {
    const r = parsePalette(input.text, {
      now: ctx.nowIso,
      timezone: timezoneOf(ctx.db),
      projects: ctx.db
        .select()
        .from(projects)
        .where(isNull(projects.deletedAt))
        .all()
        .map((p) => ({ id: p.id, name: p.name, area: p.area, archived: p.archived })),
      tasks: ctx.db.select().from(tasks).where(isNull(tasks.deletedAt)).all().map(toLogicTask),
      goals: ctx.db.select().from(goals).where(isNull(goals.deletedAt)).all().map(toLogicGoal),
      indicators: ctx.db
        .select()
        .from(goalIndicators)
        .where(isNull(goalIndicators.deletedAt))
        .all()
        .map(toLogicIndicator),
    });
    if (isFallback(r))
      return {
        kind: 'fallback' as const,
        command: null,
        input: null,
        reason: r.reason,
        candidates: r.candidates ?? [],
      };
    return {
      kind: 'command' as const,
      command: r.command,
      input: camelizeKeys<Record<string, unknown>>(r.input),
      reason: null,
      candidates: [],
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    parse_palette: typeof command;
  }
}
