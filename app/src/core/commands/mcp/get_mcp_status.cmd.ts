import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { getPlatform } from '../../platform';
import { getPreference } from '../../preferences/read';
import { MCP_TOKEN_SECRET } from '../../mcp/appAdapter';
import { getMcpController, MCP_TUNNEL_TOKEN_SECRET } from '../../mcp/controller';
import { MCP_GROUP_INFO, MCP_GROUPS } from '../../mcp/groups';

/** MCP server state for Settings (never returns the token). */
const command = defineCommand({
  name: 'get_mcp_status',
  description: 'MCP server status: on/off, port, errors, tool groups, remote access and exposed tools.',
  input: z.object({}),
  output: z.object({
    enabled: z.boolean(),
    running: z.boolean(),
    configured_port: z.number(),
    port: z.number().nullable(),
    address: z.string().nullable(),
    url: z.string().nullable(),
    error: z.string().nullable(),
    tools: z.array(z.string()),
    has_token: z.boolean(),
    groups: z.array(
      z.object({
        id: z.enum(MCP_GROUPS),
        label: z.string(),
        description: z.string(),
        scope: z.string(),
        tools: z.array(z.string()),
        local: z.boolean(),
        remote: z.boolean(),
      }),
    ),
    remote: z.object({
      enabled: z.boolean(),
      mode: z.enum(['quick', 'named']),
      state: z.enum(['stopped', 'starting', 'online', 'reconnecting', 'error']),
      public_url: z.string().nullable(),
      mcp_url: z.string().nullable(),
      error: z.string().nullable(),
      restarts: z.number(),
      online_since: z.string().nullable(),
      listener_port: z.number().nullable(),
      cloudflared: z.object({
        found: z.boolean(),
        source: z.enum(['preference', 'installed', 'system']).nullable(),
        path: z.string().nullable(),
      }),
      has_tunnel_token: z.boolean(),
      tools: z.array(z.string()),
    }),
  }),
  mutates: false,
  exposeToAi: true,
  run(ctx) {
    const pref = getPreference(ctx.db, 'mcp');
    const remotePref = getPreference(ctx.db, 'mcp.remote');
    const groupsPref = getPreference(ctx.db, 'mcp.groups');
    const status = getMcpController()?.status() ?? {
      enabled: pref.enabled,
      running: false,
      configured_port: pref.port,
      port: null,
      address: null,
      url: null,
      error: null,
      tools: [],
      groups: MCP_GROUPS.map((id) => ({
        id,
        tools: [],
        local: groupsPref.local.includes(id),
        remote: groupsPref.remote.includes(id),
      })),
      remote: {
        enabled: remotePref.enabled,
        mode: remotePref.mode,
        state: 'stopped' as const,
        public_url: null,
        mcp_url: null,
        error: null,
        restarts: 0,
        online_since: null,
        listener_port: null,
        cloudflared: { found: false, source: null, path: null },
        has_tunnel_token:
          getPlatform().secrets.has(MCP_TUNNEL_TOKEN_SECRET) &&
          !getPlatform().secrets.needsReentry?.(MCP_TUNNEL_TOKEN_SECRET),
        tools: [],
      },
    };
    return {
      ...status,
      groups: status.groups.map((g) => ({ ...g, ...MCP_GROUP_INFO[g.id] })),
      has_token: getPlatform().secrets.has(MCP_TOKEN_SECRET),
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_mcp_status: typeof command;
  }
}
