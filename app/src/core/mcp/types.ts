import type { ZodType } from 'zod';

/**
 * The slice of the app's command contract (SPEC §2.2) that the MCP layer needs.
 * The app's real `Command` objects satisfy this structurally, so the registry can be passed in as-is.
 */
export interface McpCommandDef {
  name: string;
  input: ZodType;
  output?: ZodType;
  mutates: boolean;
  /** Only commands with `exposeToMcp: true` become MCP tools. */
  exposeToMcp?: boolean;
  /** Shown to the MCP client. Falls back to the input schema's `.describe()` text, then to the name. */
  description?: string;
  /** Human-friendly name for UIs. */
  title?: string;
}

export type CommandError = { code: string; message: string; field?: string };

export type CommandResult<O = unknown> =
  { ok: true; data: O; changes: unknown[]; undoToken?: string } | { ok: false; error: CommandError };

export interface McpRunContext {
  actor: 'mcp';
  batchId: string;
  /** Who is calling (set by the remote listener; absent = the local listener). Used by get_server_info. */
  caller?: McpCaller;
}

export interface McpCaller {
  connection: 'local' | 'remote';
  clientName?: string;
  /** remote: the verified token's scopes (`tools:<group>`) */
  scopes?: string[];
}

/** Injected command bus entry point. It validates the input with the command's Zod schema itself. */
export type RunCommand = (
  name: string,
  input: unknown,
  ctx: McpRunContext,
) => CommandResult | Promise<CommandResult>;

export type TokenGetter = () => string | null | undefined | Promise<string | null | undefined>;

export interface McpLogger {
  debug?(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export const silentLogger: McpLogger = {
  info() {},
  warn() {},
  error() {},
};
