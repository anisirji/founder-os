import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { getMcpController } from '../../mcp/controller';
import { consentRequestSchema } from './schemas';

/** Remote MCP sign-in requests waiting for the owner (Settings → MCP consent cards). */
const command = defineCommand({
  name: 'list_mcp_oauth_requests',
  description: 'Remote MCP connection requests waiting for approval.',
  input: z.object({}),
  output: z.array(consentRequestSchema),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run() {
    return getMcpController()?.oauth.listRequests() ?? [];
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_mcp_oauth_requests: typeof command;
  }
}
