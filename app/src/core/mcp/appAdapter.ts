/**
 * Thin adapter between the MCP module (this folder, moved unchanged from worktree/mcp) and the app.
 *
 * The module already accepts the app's Command objects structurally (`McpCommandDef`) and a bus-like
 * `runCommand(name, input, { actor: 'mcp', batchId })`. This maps those onto `CommandBus`, the `mcp`
 * preference (`{ enabled, port }`) and the `mcp.token` secret. Starting/stopping the server from the
 * preference (a service), the Settings UI and the token file are left to the reports/calendar/MCP domain.
 *
 *   const handle = await startMcpServer(mcpOptionsFromApp({ db, bus, version: app.getVersion(), logger }));
 */
import type { CommandBus } from '../bus/bus';
import type { Db } from '../db/client';
import { newId } from '../db/ids';
import { getPlatform } from '../platform';
import { getPreference } from '../preferences/read';
import type { StartMcpServerOptions } from './server';
import type { McpLogger, RunCommand } from './types';

/** safeStorage secret holding the bearer token (CONVENTIONS §7). */
export const MCP_TOKEN_SECRET = 'mcp.token';

/**
 * `runCommand` → `bus.runRaw` with actor `mcp` and the module's per-call batch id (one tool call = one undo
 * step). `confirm: 'always'` commands come back as `confirmation_required` from the bus; the pending-approval
 * flow of DECISIONS §23 (MCP changes touching >3 entities or apply_schedule) still has to be built.
 */
export function mcpRunCommandViaBus(bus: CommandBus): RunCommand {
  return (name, input, ctx) => bus.runRaw(name, input, { actor: ctx.actor, batchId: ctx.batchId });
}

export function mcpOptionsFromApp(o: {
  db: Db;
  bus: CommandBus;
  version?: string;
  logger?: McpLogger;
}): StartMcpServerOptions {
  return {
    port: getPreference(o.db, 'mcp').port,
    getToken: () => getPlatform().secrets.get(MCP_TOKEN_SECRET),
    // The module keeps only `exposeToMcp: true` entries.
    commands: o.bus
      .list()
      .map((c) => o.bus.get(c.name))
      .filter((c): c is NonNullable<typeof c> => !!c),
    runCommand: mcpRunCommandViaBus(o.bus),
    newBatchId: () => newId(),
    serverInfo: { name: 'founder-os', ...(o.version ? { version: o.version } : {}) },
    ...(o.logger ? { logger: o.logger } : {}),
  };
}
