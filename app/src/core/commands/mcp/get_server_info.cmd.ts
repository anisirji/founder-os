import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { getMcpController } from '../../mcp/controller';
import { MCP_GROUPS } from '../../mcp/groups';
import { getPreference } from '../../preferences/read';
import { stableRemoteMcpUrl } from './_guide';

/**
 * Connection check for MCP clients (DECISIONS §36), available with every tool group. Over MCP the app version,
 * connection, client and the caller's own tool groups are filled in by the MCP layer (`withServerInfo`).
 */
const command = defineCommand({
  name: 'get_server_info',
  description:
    "Check the Founder OS connection: app version, public hostname, the tool groups this client may use, the owner's time zone and the current time. Read-only; call it first to verify the connection.",
  input: z.object({}),
  output: z.object({
    server: z.literal('founder-os'),
    app_version: z.string().nullable(),
    connection: z.enum(['local', 'remote']).nullable(),
    client: z.string().nullable(),
    tool_groups: z.array(z.enum(MCP_GROUPS)),
    hostname: z.string().nullable(),
    mcp_url: z.string().nullable(),
    remote_online: z.boolean(),
    time_zone: z.string(),
    mac_time_zone: z.string(),
    server_time: z.string(),
  }),
  mutates: false,
  exposeToAi: false,
  run(ctx) {
    const remote = getMcpController()?.status().remote;
    const url = remote?.mcp_url ?? stableRemoteMcpUrl(ctx.db);
    const hostname = url ? (URL.canParse(url) ? new URL(url).hostname : null) : null;
    return {
      server: 'founder-os' as const,
      app_version: null,
      connection: null,
      client: null,
      tool_groups: [],
      hostname,
      mcp_url: url,
      remote_online: remote?.state === 'online',
      time_zone: getPreference(ctx.db, 'work.timezone'),
      mac_time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      server_time: ctx.nowIso,
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_server_info: typeof command;
  }
}
