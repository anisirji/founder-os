import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { extractions } from '../../db/schema';
import { closeItemIfSettled } from '../../inbox/accept';

/** Reject a proposed extraction card: nothing is created; reprocessing will not propose it again. */
const command = defineCommand({
  name: 'reject_extraction',
  description: 'Reject a proposed inbox extraction (nothing is created).',
  input: z.object({ id: z.string() }),
  output: z.object({ id: z.string(), status: z.literal('rejected') }),
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const x = ctx.getOrThrow(extractions, input.id);
    if (x.status !== 'proposed') throw new CommandError('conflict', `This card is already ${x.status}`);
    ctx.update(extractions, x.id, { status: 'rejected' });
    closeItemIfSettled(ctx, x.inboxItemId);
    return { id: x.id, status: 'rejected' as const };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    reject_extraction: typeof command;
  }
}
