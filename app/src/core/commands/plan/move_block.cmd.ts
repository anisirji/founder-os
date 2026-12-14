import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { isoDateTime } from '../../bus/zod';
import { blockOut, getBlockRow, projectInfo, timezoneOf } from '../../plan/blocks';
import { applySchedule } from '../../plan/schedule';
import { blockSchema } from './schemas';

/**
 * Move or resize a block. Writes a new block version in a new plan revision; the old row stays with
 * superseded_by set. Fixed / protected blocks: refused for ai, mcp and import (`locked`); the user must
 * pass `confirmLocked: true` (otherwise `confirmation_required`).
 */
const command = defineCommand({
  name: 'move_block',
  description:
    'Move or resize a plan block (keeps the original as history). Fixed and protected blocks cannot be moved by the AI.',
  input: z.object({
    id: z.string(),
    startAt: isoDateTime().describe('New UTC ISO start'),
    endAt: isoDateTime().describe('New UTC ISO end'),
    reason: z.string().trim().max(300).optional(),
    confirmLocked: z
      .boolean()
      .optional()
      .describe('User confirmed changing a fixed/protected block (ignored for AI and MCP)'),
  }),
  output: blockSchema.extend({ previousId: z.string() }),
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const res = applySchedule(
      ctx,
      { upserts: [{ id: input.id, startAt: input.startAt, endAt: input.endAt }], deletes: [] },
      { reason: input.reason ?? 'Block moved', confirmLocked: input.confirmLocked },
    );
    const toId = res.moved[0]?.toId;
    if (!toId) {
      const row = getBlockRow(ctx.db, input.id);
      if (!row) throw new CommandError('not_found', `Block ${input.id} not found`);
      return { ...blockOut(row, timezoneOf(ctx.db), projectInfo(ctx.db)), previousId: input.id };
    }
    const row = getBlockRow(ctx.db, toId)!;
    return { ...blockOut(row, timezoneOf(ctx.db), projectInfo(ctx.db)), previousId: input.id };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    move_block: typeof command;
  }
}
