import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { oauthService } from './_remote';
import { consentRequestSchema } from './schemas';

/**
 * Owner approves or denies a remote MCP sign-in (OAuth consent). Approve may narrow the scopes (tool groups).
 * Never an AI or MCP tool: a client must not be able to approve itself.
 */
const command = defineCommand({
  name: 'decide_mcp_oauth_request',
  description: 'Approve or deny a remote MCP connection request.',
  input: z.object({
    id: z.string().min(1),
    decision: z.enum(['approve', 'deny']),
    scopes: z.array(z.string()).optional(),
  }),
  output: consentRequestSchema,
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run(ctx, input) {
    if (ctx.actor !== 'user') throw new CommandError('forbidden', 'Only the owner can approve connections');
    try {
      return oauthService().decide(input.id, input.decision === 'approve', input.scopes);
    } catch (e) {
      const m = (e as Error).message;
      if (m === 'not_found')
        throw new CommandError('not_found', 'This request expired or was already decided');
      if (m === 'no_scopes')
        throw new CommandError('validation_error', 'Keep at least one tool group', 'scopes');
      throw e;
    }
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    decide_mcp_oauth_request: typeof command;
  }
}
