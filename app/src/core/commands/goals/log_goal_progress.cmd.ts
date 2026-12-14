import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { goalIndicators, goalProgress, goals } from '../../db/schema';
import { localDateOf } from '../../logic';
import { timezoneOf } from '../../goals/summary';
import { localDate, progressSchema } from './schemas';

const command = defineCommand({
  name: 'log_goal_progress',
  description:
    'Log progress on a goal: a value delta (numeric goals add it to the current value), optionally against a leading indicator, with a note and evidence (task/inbox/activity/tracker id).',
  input: z
    .object({
      goalId: z.string(),
      /** non-zero, except a note-only entry (inbox "note" updates) which logs 0 with its note */
      valueDelta: z.number(),
      /** local date (YYYY-MM-DD); default today */
      date: localDate.optional(),
      note: z.string().trim().max(500).nullish(),
      evidenceRef: z.string().max(100).nullish(),
      indicatorId: z.string().nullish(),
    })
    .refine((v) => v.valueDelta !== 0 || !!v.note, {
      message: 'Use a non-zero amount',
      path: ['valueDelta'],
    }),
  output: progressSchema.extend({ goalCurrentValue: z.number() }),
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const goal = ctx.getOrThrow(goals, input.goalId);
    if (input.indicatorId) {
      const ind = ctx.getOrThrow(goalIndicators, input.indicatorId);
      if (ind.goalId !== goal.id)
        throw new CommandError('validation_error', 'That indicator belongs to another goal', 'indicatorId');
    }
    const row = ctx.insert(goalProgress, {
      goalId: goal.id,
      date: input.date ?? localDateOf(ctx.nowIso, timezoneOf(ctx.db)),
      valueDelta: input.valueDelta,
      note: input.note || null,
      evidenceRef: input.evidenceRef ?? null,
      indicatorId: input.indicatorId ?? null,
    });
    // Indicator progress is a leading signal, not the result (logic README resolution 10).
    let current = goal.currentValue;
    if (goal.kind === 'numeric' && !input.indicatorId) {
      current = goal.currentValue + input.valueDelta;
      ctx.update(goals, goal.id, { currentValue: current });
    }
    return { ...row, goalCurrentValue: current };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    log_goal_progress: typeof command;
  }
}
