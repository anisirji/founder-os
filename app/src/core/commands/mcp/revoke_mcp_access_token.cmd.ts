import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { accessTokenService } from './_remote';

/** Revoke a per-device MCP access token: the next request with it is rejected. */
const command = defineCommand({
  name: 'revoke_mcp_access_token',
  description: 'Revoke a remote MCP access token.',
  input: z.object({ id: z.string().min(1) }),
  output: z.object({ revoked: z.literal(true) }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run(ctx, input) {
    if (ctx.actor !== 'user') throw new CommandError('forbidden', 'Only the owner can revoke access tokens');
    if (!accessTokenService().revoke(input.id)) throw new CommandError('not_found', 'Unknown token');
    return { revoked: true as const };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    revoke_mcp_access_token: typeof command;
  }
}
