import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { applySchedule } from '../../plan/schedule';

/** Soft-delete a current block (fixed / protected: refused for AI and MCP, confirm for the user). */
const command = defineCommand({
  name: 'delete_block',
  description:
    'Remove a plan block from the plan (soft delete, undoable). Fixed and protected blocks are refused for the AI.',
  input: z.object({
    id: z.string(),
    reason: z.string().trim().max(300).optional(),
    confirmLocked: z.boolean().optional(),
  }),
  output: z.object({ id: z.string(), deletedAt: z.string() }),
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    applySchedule(
      ctx,
      { upserts: [], deletes: [input.id] },
      { reason: input.reason ?? 'Block deleted', confirmLocked: input.confirmLocked },
    );
    return { id: input.id, deletedAt: ctx.nowIso };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    delete_block: typeof command;
  }
}
