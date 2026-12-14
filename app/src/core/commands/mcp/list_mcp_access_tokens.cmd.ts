import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { getMcpController } from '../../mcp/controller';
import { accessTokenSchema } from './schemas';

/** Per-device MCP access tokens (names, groups, expiry, last use). Never the tokens themselves. */
const command = defineCommand({
  name: 'list_mcp_access_tokens',
  description: 'Remote MCP access tokens (without the secret values).',
  input: z.object({}),
  output: z.array(accessTokenSchema),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run() {
    return getMcpController()?.accessTokens.list() ?? [];
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_mcp_access_tokens: typeof command;
  }
}
