import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { MCP_GROUPS } from '../../mcp/groups';
import { accessTokenService, asCommandError } from './_remote';
import { accessTokenSchema } from './schemas';

/**
 * Create a per-device MCP access token (DECISIONS §36) for Codex on another machine or in Codex cloud. The token is
 * in this result ONCE; only its hash is stored. Owner only: never an AI or MCP tool (a client must not mint itself
 * new access).
 */
const command = defineCommand({
  name: 'create_mcp_access_token',
  description: 'Create a remote MCP access token for one device (shown once).',
  input: z.object({
    name: z.string().trim().min(1).max(80),
    groups: z.array(z.enum(MCP_GROUPS)).min(1),
    expiresAt: z.string().datetime({ offset: true }).nullish(),
    clientNote: z.string().max(200).nullish(),
  }),
  output: z.object({ token: z.string(), info: accessTokenSchema }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run(ctx, input) {
    if (ctx.actor !== 'user') throw new CommandError('forbidden', 'Only the owner can create access tokens');
    try {
      return accessTokenService().create(input);
    } catch (e) {
      return asCommandError(e);
    }
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    create_mcp_access_token: typeof command;
  }
}
