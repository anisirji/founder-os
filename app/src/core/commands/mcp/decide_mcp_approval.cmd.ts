import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { newId } from '../../db/ids';
import { mcpApprovals } from '../../db/tables/mcp';
import { getConnectRuntime } from '../../importexport/runtimePort';
import { approvalSchema } from './schemas';

/**
 * Approve or reject a pending MCP change (DECISIONS §23). Approve runs the stored command as actor `mcp`
 * (confirmed) and marks the request in the SAME undo batch, so one ⌘Z reverts both. Reject is its own undoable
 * batch by the user. A command that fails on approval marks the request `failed` with the error.
 */
const command = defineCommand({
  name: 'decide_mcp_approval',
  description: 'Approve or reject a pending MCP change.',
  input: z.object({ id: z.string(), decision: z.enum(['approve', 'reject']) }),
  output: z.object({ approval: approvalSchema, undoToken: z.string().nullable() }),
  mutates: false,
  exposeToAi: false,
  async run(ctx, input) {
    const row = ctx.getOrThrow(mcpApprovals, input.id);
    if (row.status !== 'pending')
      throw new CommandError('conflict', `This request was already ${row.status}`);
    const { bus } = getConnectRuntime();
    const mark = async (
      patch: Record<string, unknown>,
      opts: { actor: 'user' | 'mcp'; batchId?: string },
    ) => {
      const res = await bus.runRaw('mark_mcp_approval', { id: row.id, ...patch }, opts);
      if (!res.ok) throw new CommandError(res.error.code, res.error.message);
      return res;
    };
    if (input.decision === 'reject') {
      const res = await mark({ status: 'rejected' }, { actor: 'user' });
      return { approval: res.data as z.output<typeof approvalSchema>, undoToken: res.undoToken ?? null };
    }
    const batchId = newId(ctx.now.getTime());
    const applied = await bus.runRaw(row.command, row.input, { actor: 'mcp', confirmed: true, batchId });
    if (!applied.ok) {
      const res = await mark(
        { status: 'failed', error: `${applied.error.code}: ${applied.error.message}` },
        { actor: 'user' },
      );
      return { approval: res.data as z.output<typeof approvalSchema>, undoToken: res.undoToken ?? null };
    }
    const res = await mark(
      { status: 'approved', result: applied.data ?? null, batchId },
      { actor: 'mcp', batchId },
    );
    return { approval: res.data as z.output<typeof approvalSchema>, undoToken: batchId };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    decide_mcp_approval: typeof command;
  }
}
