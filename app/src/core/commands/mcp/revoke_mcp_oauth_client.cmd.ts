import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { oauthService } from './_remote';

/** Disconnect a remote MCP client: every token it holds stops working at once. */
const command = defineCommand({
  name: 'revoke_mcp_oauth_client',
  description: 'Disconnect a remote MCP client and revoke its tokens.',
  input: z.object({ id: z.string().min(1) }),
  output: z.object({ revoked: z.literal(true) }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run(_ctx, input) {
    if (!oauthService().revokeClient(input.id)) throw new CommandError('not_found', 'Unknown client');
    return { revoked: true as const };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    revoke_mcp_oauth_client: typeof command;
  }
}
