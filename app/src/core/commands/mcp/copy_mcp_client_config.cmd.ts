import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { getConnectPorts } from '../../importexport/runtimePort';
import { clientConfig } from '../../mcp/clientConfig';
import { ensureToken, getMcpController, tokenFilePath } from '../../mcp/controller';
import { getPreference } from '../../preferences/read';

/**
 * Puts a ready MCP client config on the clipboard (main writes the clipboard, so the token never reaches the
 * renderer). claudeCode = HTTP with the Authorization header; claudeDesktop = the stdio shim reading the token file.
 */
const command = defineCommand({
  name: 'copy_mcp_client_config',
  description: 'Copy an MCP client config (with the access token) to the clipboard.',
  input: z.object({
    client: z.enum(['claudeCode', 'claudeDesktop', 'http', 'command']).default('claudeCode'),
  }),
  output: z.object({ copied: z.literal(true), client: z.string(), url: z.string() }),
  mutates: false,
  exposeToAi: false,
  run(ctx, input) {
    const copy = getConnectPorts().copyText;
    if (!copy) throw new CommandError('unavailable', 'Clipboard is not available');
    const port = getMcpController()?.status().port ?? getPreference(ctx.db, 'mcp').port;
    const token = ensureToken();
    const cfg = clientConfig({
      port,
      token,
      shim: input.client === 'claudeDesktop' ? { tokenFile: tokenFilePath() } : undefined,
    });
    const text =
      input.client === 'claudeDesktop'
        ? cfg.claudeDesktop.text
        : input.client === 'http'
          ? cfg.http.text
          : input.client === 'command'
            ? cfg.claudeCode.command
            : cfg.claudeCode.text;
    copy(text);
    return { copied: true as const, client: input.client, url: cfg.url };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    copy_mcp_client_config: typeof command;
  }
}
