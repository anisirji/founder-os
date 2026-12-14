import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { JOB_TYPE_PROCESS_INBOX } from '../../capture/types';
import { inboxItems } from '../../db/schema';

/**
 * "Process" / "Retry" / "Reprocess": queue an `inbox.process` job with `auto: false` (manual requests bypass
 * the daily auto cap, SPEC §6.5). The item shows `processing` straight away.
 */
const command = defineCommand({
  name: 'process_inbox_item',
  description: 'Process (or retry) an inbox item with AI now, creating proposed tasks, goals and events.',
  input: z.object({ id: z.string() }),
  output: z.object({ id: z.string(), jobId: z.string() }),
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const item = ctx.getOrThrow(inboxItems, input.id);
    if (item.status === 'done') throw new CommandError('conflict', 'This item is already done');
    ctx.update(inboxItems, item.id, { status: 'processing', error: null });
    const jobId = ctx.enqueueJob(JOB_TYPE_PROCESS_INBOX, { inboxItemId: item.id, auto: false });
    return { id: item.id, jobId };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    process_inbox_item: typeof command;
  }
}
