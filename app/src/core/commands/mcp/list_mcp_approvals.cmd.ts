import { and, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { MCP_APPROVAL_STATUSES, mcpApprovals } from '../../db/tables/mcp';
import { approvalSchema } from './schemas';

/** MCP approval requests, newest first (pending only by default). */
const command = defineCommand({
  name: 'list_mcp_approvals',
  description: 'List MCP approval requests.',
  input: z.object({
    status: z.enum(MCP_APPROVAL_STATUSES).optional(),
    limit: z.number().int().min(1).max(200).default(50),
  }),
  output: z.array(approvalSchema),
  mutates: false,
  exposeToAi: true,
  run(ctx, input) {
    return ctx.db
      .select()
      .from(mcpApprovals)
      .where(
        and(isNull(mcpApprovals.deletedAt), input.status ? eq(mcpApprovals.status, input.status) : undefined),
      )
      .orderBy(desc(mcpApprovals.createdAt))
      .limit(input.limit)
      .all();
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_mcp_approvals: typeof command;
  }
}
