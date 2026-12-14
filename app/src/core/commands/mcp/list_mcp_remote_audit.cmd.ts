import { z } from 'zod';
import { desc } from 'drizzle-orm';
import { defineCommand } from '../../bus/types';
import { mcpRemoteAudit } from '../../db/tables/mcpRemote';

/** Audit log of remote MCP requests (tool calls, sign-ins, rejections). Tool calls link to change_log by batchId. */
const command = defineCommand({
  name: 'list_mcp_remote_audit',
  description: 'Recent remote MCP activity (audit log).',
  input: z.object({ limit: z.number().int().min(1).max(500).default(50) }),
  output: z.array(
    z.object({
      id: z.string(),
      at: z.string(),
      event: z.string(),
      tool: z.string().nullable(),
      ok: z.boolean(),
      detail: z.string().nullable(),
      clientName: z.string().nullable(),
      batchId: z.string().nullable(),
      ip: z.string().nullable(),
    }),
  ),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run(ctx, input) {
    return ctx.db
      .select({
        id: mcpRemoteAudit.id,
        at: mcpRemoteAudit.at,
        event: mcpRemoteAudit.event,
        tool: mcpRemoteAudit.tool,
        ok: mcpRemoteAudit.ok,
        detail: mcpRemoteAudit.detail,
        clientName: mcpRemoteAudit.clientName,
        batchId: mcpRemoteAudit.batchId,
        ip: mcpRemoteAudit.ip,
      })
      .from(mcpRemoteAudit)
      .orderBy(desc(mcpRemoteAudit.at), desc(mcpRemoteAudit.id))
      .limit(input.limit)
      .all();
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_mcp_remote_audit: typeof command;
  }
}
