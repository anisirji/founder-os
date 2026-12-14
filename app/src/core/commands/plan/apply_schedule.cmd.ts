import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { getBlockRow } from '../../plan/blocks';
import { applySchedule } from '../../plan/schedule';
import { weekCareerShare } from '../../plan/share';
import { applyResultSchema, careerShareSchema, scheduleChangesInput } from './schemas';

/**
 * Apply a schedule change atomically in one batch (one ⌘Z): new and moved blocks go into a plan revision,
 * originals are superseded (never overwritten), deletes are soft. Any locked / overlap problem aborts the
 * whole batch. AI and MCP callers always need a preview and the user's approval first (confirm 'always').
 */
const command = defineCommand({
  name: 'apply_schedule',
  description:
    'Apply a schedule change (create/move/remove blocks) in one undoable batch. Always previewed with propose_schedule and approved by the user first.',
  input: z.object({
    ...scheduleChangesInput,
    confirmLocked: z.boolean().optional(),
  }),
  output: applyResultSchema.extend({ careerShare: careerShareSchema.nullable() }),
  mutates: true,
  exposeToAi: true,
  confirm: 'always',
  exposeToMcp: true,
  run(ctx, input) {
    if (!input.upserts.length && !input.deletes.length)
      throw new CommandError('validation_error', 'Nothing to apply', 'upserts');
    const res = applySchedule(
      ctx,
      { upserts: input.upserts, deletes: input.deletes },
      { reason: input.reason ?? 'Schedule applied', confirmLocked: input.confirmLocked },
    );
    const anyId = res.created[0] ?? res.moved[0]?.toId ?? res.deleted[0];
    const row = anyId ? getBlockRow(ctx.db, anyId) : undefined;
    return {
      ...res,
      careerShare: row ? weekCareerShare(ctx.db, row.startAt) : null,
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    apply_schedule: typeof command;
  }
}
