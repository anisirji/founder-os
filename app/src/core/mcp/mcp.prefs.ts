import { z } from 'zod';
import { definePreference } from '../preferences/define';
import { DEFAULT_GROUPS, MCP_GROUPS } from './groups';

/**
 * Placeholder for the named-tunnel hostname (DECISIONS §33): shown in Settings → Remote access and in the setup
 * guide until you set your own (`mcp.remote.hostname`). Never used to connect.
 */
export const EXAMPLE_REMOTE_HOSTNAME = 'os.example.com';

const groupList = z.array(z.enum(MCP_GROUPS)).max(MCP_GROUPS.length);

/** Which MCP tool groups each connection type may use (Settings → MCP). */
export const mcpGroups = definePreference({
  key: 'mcp.groups',
  description: 'MCP tool groups enabled for local (Codex/Claude) and remote (ChatGPT) connections.',
  schema: z.object({ local: groupList, remote: groupList }),
  default: DEFAULT_GROUPS,
});

/**
 * Remote access (DECISIONS §32): a Cloudflare tunnel to a separate loopback listener that serves only the MCP
 * path and its OAuth endpoints. quick = trycloudflare.com (no account, URL changes on every start);
 * named = a Cloudflare-dashboard tunnel run with a token (secret `mcp.tunnel_token`) on a stable hostname.
 */
export const mcpRemote = definePreference({
  key: 'mcp.remote',
  description: 'Remote MCP access through a Cloudflare tunnel (off by default).',
  schema: z.object({
    enabled: z.boolean(),
    mode: z.enum(['quick', 'named']),
    /** named mode: the public hostname routed to this Mac, e.g. mcp.example.com */
    hostname: z
      .string()
      .regex(
        /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i,
        'A hostname like mcp.example.com',
      )
      .nullable(),
    /** loopback port the tunnel forwards to (the remote listener) */
    port: z.number().int().min(1024).max(65535),
    /** optional path to an existing cloudflared binary */
    cloudflaredPath: z.string().nullable(),
  }),
  default: {
    enabled: false,
    mode: 'quick',
    hostname: null,
    port: 7458,
    cloudflaredPath: null,
  },
});

declare module '@shared/preferences' {
  interface PreferenceMap {
    'mcp.groups': z.output<typeof mcpGroups.schema>;
    'mcp.remote': z.output<typeof mcpRemote.schema>;
  }
}
