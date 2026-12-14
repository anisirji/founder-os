import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { getAi } from '../../ai/runtime';

/**
 * Apply or Discard an AI preview card. Apply runs the gated command as actor `ai` in the turn's undo batch;
 * Discard writes nothing at all (not even change_log, S3-25).
 */
const command = defineCommand({
  name: 'ai_resolve_confirmation',
  description: 'Apply or discard a pending AI change preview.',
  input: z.object({ confirmationId: z.string(), approve: z.boolean() }),
  output: z.object({
    status: z.enum(['applied', 'discarded']),
    undoToken: z.string().nullable(),
    data: z.unknown().optional(),
  }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  async run(_ctx, input) {
    const ai = getAi();
    const p = ai.confirmations.get(input.confirmationId);
    if (!p) throw new CommandError('not_found', 'This preview has expired; ask again');
    ai.confirmations.delete(input.confirmationId);
    if (!input.approve) {
      p.executor.discard(input.confirmationId);
      return { status: 'discarded' as const, undoToken: null };
    }
    const res = await p.executor.approve(input.confirmationId);
    if (!res.ok) throw new CommandError(res.error.code, res.error.message, res.error.field);
    return { status: 'applied' as const, undoToken: p.batchId, data: res.data };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    ai_resolve_confirmation: typeof command;
  }
}
