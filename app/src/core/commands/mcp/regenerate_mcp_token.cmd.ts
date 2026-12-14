import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { getPlatform } from '../../platform';
import { MCP_TOKEN_SECRET } from '../../mcp/appAdapter';
import { getMcpController } from '../../mcp/controller';
import { generateToken } from '../../mcp/token';

/** New MCP bearer token (the old one stops working at once). The token itself never leaves main. */
const command = defineCommand({
  name: 'regenerate_mcp_token',
  description: 'Generate a new MCP access token; clients must copy the new config.',
  input: z.object({}),
  output: z.object({ regenerated: z.literal(true) }),
  mutates: false,
  exposeToAi: false,
  async run(ctx) {
    const ctl = getMcpController();
    if (ctl) await ctl.regenerateToken();
    else getPlatform().secrets.set(MCP_TOKEN_SECRET, generateToken());
    ctx.emit('secrets:changed', { name: MCP_TOKEN_SECRET });
    return { regenerated: true as const };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    regenerate_mcp_token: typeof command;
  }
}
