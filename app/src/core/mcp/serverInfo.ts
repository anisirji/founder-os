/**
 * `get_server_info` (DECISIONS §36): a read-only connection check every authenticated MCP client can call. The
 * command itself returns what the app knows (hostname, URL, time zones, time); this wrapper adds what only the MCP
 * layer knows: the app version, the connection type, the calling client and the tool groups IT may use.
 */
import type { McpGroup } from './groups';
import type { McpCaller, RunCommand } from './types';

export const SERVER_INFO_TOOL = 'get_server_info';

export interface ServerInfoExtras {
  app_version: string | null;
  connection: 'local' | 'remote';
  client: string | null;
  tool_groups: McpGroup[];
}

/** Wrap a run function so a successful get_server_info result carries the caller-specific fields. */
export function withServerInfo(run: RunCommand, extras: (caller: McpCaller) => ServerInfoExtras): RunCommand {
  return async (name, input, ctx) => {
    const result = await run(name, input, ctx);
    if (name !== SERVER_INFO_TOOL || !result.ok) return result;
    const caller: McpCaller = ctx.caller ?? { connection: 'local' };
    return { ...result, data: { ...(result.data as Record<string, unknown>), ...extras(caller) } };
  };
}
