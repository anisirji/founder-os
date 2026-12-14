import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { INBOX_STATUSES, inboxItems } from '../../db/schema';
import { requireSystem } from './internal';

/** Internal (inbox.process worker → InboxPort.setStatus). Not exposed to AI / MCP. */
const command = defineCommand({
  name: 'inbox_set_status',
  description: 'Internal: set an inbox item status and error message.',
  input: z.object({
    id: z.string(),
    status: z.enum(INBOX_STATUSES),
    error: z.string().max(2000).nullable().optional(),
  }),
  output: z.object({ id: z.string(), status: z.enum(INBOX_STATUSES) }),
  mutates: true,
  exposeToAi: false,
  exposeToMcp: false,
  run(ctx, input) {
    requireSystem(ctx);
    ctx.getOrThrow(inboxItems, input.id);
    const row = ctx.update(inboxItems, input.id, {
      status: input.status,
      ...(input.error !== undefined ? { error: input.error } : {}),
    });
    return { id: row.id, status: row.status };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    inbox_set_status: typeof command;
  }
}
