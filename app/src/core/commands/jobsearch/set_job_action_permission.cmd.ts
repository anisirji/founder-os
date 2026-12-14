import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { changePolicy } from '../../jobsearch/policyChange';
import { ACTION_CATEGORIES, compactPatch, permissionPatchSchema } from '../../jobsearch/types';
import { agentId, JOBS_MCP_GROUP, policyChangeResult, text } from './schemas';

const command = defineCommand({
  name: 'set_job_action_permission',
  description:
    'Change one action permission (search_save, tailor_draft, submit, reply, follow_up, outreach): on/off, daily limit, conditions. Narrowing applies at once; turning a category on, raising limits or loosening conditions from the AI waits for owner approval.',
  input: z.object({
    category: z.enum(ACTION_CATEGORIES),
    permission: permissionPatchSchema,
    note: text(300).nullish(),
    /** who asks, e.g. "codex" (named in the owner's approval request) */
    agentId: agentId.nullish(),
  }),
  output: policyChangeResult,
  mutates: true,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const patch = compactPatch(input.permission);
    if (!Object.keys(patch).length)
      throw new CommandError('validation_error', 'permission: nothing to change', 'permission');
    return changePolicy(
      ctx,
      { kind: 'permission', category: input.category, patch },
      {
        note: input.note,
        agentId: input.agentId,
      },
    );
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    set_job_action_permission: typeof command;
  }
}
