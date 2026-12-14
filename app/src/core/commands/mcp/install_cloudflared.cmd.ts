import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { getMcpController } from '../../mcp/controller';
import { CLOUDFLARED_VERSION } from '../../mcp/tunnel/cloudflared';

/** Download cloudflared (pinned version, SHA-256 verified) into the app's data folder for remote access. */
const command = defineCommand({
  name: 'install_cloudflared',
  description: 'Download and verify cloudflared for MCP remote access.',
  input: z.object({}),
  output: z.object({ path: z.string(), version: z.string() }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  async run() {
    const ctl = getMcpController();
    if (!ctl) throw new CommandError('unavailable', 'The MCP service is not running');
    try {
      const path = await ctl.installCloudflared();
      await ctl.sync();
      return { path, version: CLOUDFLARED_VERSION };
    } catch (e) {
      throw new CommandError('unavailable', (e as Error).message);
    }
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    install_cloudflared: typeof command;
  }
}
