import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { getMcpController } from '../../mcp/controller';

/** Remote MCP clients the owner approved (ChatGPT, Claude...) with their live tokens. */
const command = defineCommand({
  name: 'list_mcp_oauth_clients',
  description: 'Connected remote MCP clients.',
  input: z.object({}),
  output: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(['dcr', 'cimd']),
      name: z.string(),
      redirectHosts: z.array(z.string()),
      scopes: z.array(z.string()),
      approvedAt: z.string().nullable(),
      lastUsedAt: z.string().nullable(),
      createdAt: z.string(),
      activeTokens: z.number(),
    }),
  ),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run() {
    return getMcpController()?.oauth.listClients() ?? [];
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_mcp_oauth_clients: typeof command;
  }
}
