import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { mcpApprovals } from '../../db/tables/mcp';
import { approvalSchema } from './schemas';

/** Records the decision on a pending MCP approval (internal; use decide_mcp_approval). */
const command = defineCommand({
  name: 'mark_mcp_approval',
  description: 'Record the outcome of an MCP approval (internal).',
  input: z.object({
    id: z.string(),
    status: z.enum(['approved', 'rejected', 'failed']),
    result: z.unknown().optional(),
    error: z.string().optional(),
    batchId: z.string().optional(),
  }),
  output: approvalSchema,
  mutates: true,
  exposeToAi: false,
  run(ctx, input) {
    const row = ctx.getOrThrow(mcpApprovals, input.id);
    if (row.status !== 'pending')
      throw new CommandError('conflict', `This request was already ${row.status}`);
    const out = ctx.update(mcpApprovals, row.id, {
      status: input.status,
      decidedAt: ctx.nowIso,
      result: input.result ?? null,
      error: input.error ?? null,
      batchId: input.batchId ?? null,
    });
    ctx.emit('mcp:approval', { id: row.id, status: input.status });
    return out;
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    mark_mcp_approval: typeof command;
  }
}
