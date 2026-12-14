import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { mcpApprovals } from '../../db/tables/mcp';
import { getPlatform } from '../../platform';
import { approvalSchema } from './schemas';

/** Stores a pending MCP change (internal; created by the MCP server for bulk calls) and notifies the owner. */
const command = defineCommand({
  name: 'create_mcp_approval',
  description: 'Queue an MCP change for the owner to approve (internal).',
  input: z.object({
    command: z.string().min(1),
    input: z.unknown(),
    summary: z.string().min(1).max(300),
    entityCount: z.number().int().min(0).default(0),
  }),
  output: approvalSchema,
  mutates: true,
  exposeToAi: false,
  run(ctx, input) {
    const row = ctx.insert(mcpApprovals, {
      command: input.command,
      input: input.input ?? {},
      summary: input.summary,
      entityCount: input.entityCount,
      status: 'pending',
    });
    ctx.emit('mcp:approval', { id: row.id, status: 'pending' });
    ctx.afterCommit(() => {
      const p = getPlatform();
      const policy = row.command === 'apply_job_policy_change';
      p.notify({
        title: policy ? 'Founder OS: approve a job-search permission' : 'Founder OS: approve an MCP change',
        body: policy ? `${row.summary}. Approve or reject it in Jobs → Needs you.` : row.summary,
        // job-policy requests are decided in Jobs Today's Needs You queue
        onClick: () => p.showMainWindow(policy ? '/jobs' : '/settings'),
      });
    });
    return row;
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    create_mcp_approval: typeof command;
  }
}

declare module '@shared/events' {
  interface AniEvents {
    /** an MCP pending approval was created or decided */
    'mcp:approval': { id: string; status: string };
  }
}
