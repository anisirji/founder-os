/**
 * DECISIONS §23 pending approvals for MCP: a mutating MCP call that is bulk (`confirm: 'always'`, apply_schedule,
 * or more than 3 entities in its input) is NOT run. It is validated, stored as a pending `mcp_approvals` row
 * (notification + card in Founder OS), and only applied — as actor `mcp`, in one undo batch with the approval — when
 * the owner approves.
 */
import type { CommandBus } from '../bus/bus';
import type { AnyCommand } from '../bus/types';
import type { CommandResult, RunCommand } from './types';

export const BULK_ENTITY_LIMIT = 3;

/**
 * Array fields of jobs-group commands that describe ONE record (its board links, evidence refs, the applications an
 * unresolved message might belong to). They never make a call "bulk": an agent saving one opportunity with five
 * board links or one result with four evidence refs must not wait for approval. Permission widening still needs
 * approval (the policy commands create it themselves) and so does `apply_schedule`.
 */
export const JOBS_SINGLE_RECORD_ARRAYS: ReadonlySet<string> = new Set([
  'links',
  'addLinks',
  'evidence',
  'addEvidence',
  'candidateApplicationIds',
]);

type ApprovalCmd = Pick<AnyCommand, 'name' | 'mutates' | 'confirm'> & { mcpGroup?: string };

/**
 * Rough count of the entities a call would touch: the sum of its top-level array lengths (min 1). For jobs-group
 * commands the single-record arrays above are not counted.
 */
export function estimateEntities(input: unknown, cmd?: { mcpGroup?: string }): number {
  if (!input || typeof input !== 'object') return 1;
  const jobs = cmd?.mcpGroup === 'jobs';
  let n = 0;
  for (const [k, v] of Object.entries(input as Record<string, unknown>))
    if (Array.isArray(v) && !(jobs && JOBS_SINGLE_RECORD_ARRAYS.has(k))) n += v.length;
  return Math.max(1, n);
}

export function needsApproval(cmd: ApprovalCmd, input: unknown): boolean {
  if (!cmd.mutates) return false;
  return (
    cmd.confirm === 'always' ||
    cmd.name === 'apply_schedule' ||
    estimateEntities(input, cmd) > BULK_ENTITY_LIMIT
  );
}

export function approvalSummary(name: string, input: unknown, cmd?: { mcpGroup?: string }): string {
  const n = estimateEntities(input, cmd);
  const label = name.replace(/_/g, ' ');
  const title =
    input && typeof input === 'object' && typeof (input as { title?: unknown }).title === 'string'
      ? `: ${(input as { title: string }).title}`
      : '';
  return `${label}${title} (${n} ${n === 1 ? 'change' : 'changes'})`;
}

/** `runCommand` for the MCP server: bulk mutations become pending approvals, everything else runs as actor mcp. */
export function approvalRunCommand(bus: CommandBus): RunCommand {
  return async (name, input, ctx): Promise<CommandResult> => {
    const cmd = bus.get(name);
    if (cmd && needsApproval(cmd, input)) {
      const parsed = cmd.input.safeParse(input ?? {});
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const field = issue?.path.length ? issue.path.join('.') : undefined;
        return {
          ok: false,
          error: {
            code: 'validation_error',
            message: `${field ? `${field}: ` : ''}${issue?.message ?? 'Invalid'}`,
            ...(field ? { field } : {}),
          },
        };
      }
      const res = await bus.runRaw(
        'create_mcp_approval',
        {
          command: name,
          input: input ?? {},
          summary: approvalSummary(name, input, cmd),
          entityCount: estimateEntities(input, cmd),
        },
        { actor: 'mcp', batchId: ctx.batchId },
      );
      if (!res.ok) return res;
      const row = res.data as { id: string; summary: string };
      return {
        ok: true,
        data: {
          status: 'pending_approval',
          approval_id: row.id,
          summary: row.summary,
          message:
            'Bulk change waiting for the owner to approve it in Founder OS. Nothing has been applied yet.',
        },
        changes: [],
      };
    }
    return bus.runRaw(name, input, { actor: 'mcp', batchId: ctx.batchId });
  };
}
