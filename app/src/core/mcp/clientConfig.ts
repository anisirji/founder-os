import { DEFAULT_MCP_PORT, MCP_HOST, MCP_PATH } from './server.js';

/** Where the packaged app ships the bundled shim (electron-builder `extraResources`). */
export const DEFAULT_SHIM_PATH = '/Applications/Founder OS.app/Contents/Resources/mcp/founder-os-mcp.cjs';
/** The app's own Electron binary can run the shim as plain Node, so users need no Node install. */
export const DEFAULT_SHIM_COMMAND = '/Applications/Founder OS.app/Contents/MacOS/Founder OS';

export interface ClientConfigOptions {
  port?: number;
  token: string;
  /** Key under `mcpServers`. Default "founder-os". */
  serverName?: string;
  shim?: {
    /** Path to founder-os-mcp.cjs. Default: inside /Applications/Founder OS.app. */
    path?: string;
    /** Runtime that executes the shim. Default: the app binary with ELECTRON_RUN_AS_NODE=1. Use "node" for a system Node. */
    command?: string;
    /** Extra env for the runtime. Defaults to { ELECTRON_RUN_AS_NODE: "1" } when command is the default. */
    env?: Record<string, string>;
    /** If given, the shim reads the token from this file instead of embedding it in the config. */
    tokenFile?: string;
  };
}

interface Snippet<T> {
  config: T;
  /** Pretty JSON, ready for a "Copy" button. */
  text: string;
}

interface HttpEntry {
  type: 'http';
  url: string;
  headers: { Authorization: string };
}

interface StdioEntry {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface ClientConfigs {
  url: string;
  /** Claude Code: `.mcp.json` / `claude mcp add-json` shape, HTTP with Authorization header. */
  claudeCode: Snippet<{ mcpServers: Record<string, HttpEntry> }> & { command: string };
  /** Claude Desktop (claude_desktop_config.json): local servers there are stdio, so it runs the shim. */
  claudeDesktop: Snippet<{ mcpServers: Record<string, StdioEntry> }>;
  /** Generic HTTP client entry. */
  http: Snippet<HttpEntry>;
  /** Generic stdio entry (any MCP client that launches a command). */
  stdio: Snippet<StdioEntry>;
}

const pretty = (v: unknown) => JSON.stringify(v, null, 2);

/** POSIX shell single-quote, for the copyable `claude mcp add` command. */
function shq(s: string): string {
  return /^[A-Za-z0-9_./:@=-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

export function clientConfig(opts: ClientConfigOptions): ClientConfigs {
  const port = opts.port ?? DEFAULT_MCP_PORT;
  const name = opts.serverName ?? 'founder-os';
  const url = `http://${MCP_HOST}:${port}${MCP_PATH}`;
  const authorization = `Bearer ${opts.token}`;

  const http: HttpEntry = { type: 'http', url, headers: { Authorization: authorization } };

  const command = opts.shim?.command ?? DEFAULT_SHIM_COMMAND;
  const runtimeEnv =
    opts.shim?.env ?? (opts.shim?.command === undefined ? { ELECTRON_RUN_AS_NODE: '1' } : {});
  const stdio: StdioEntry = {
    command,
    args: [opts.shim?.path ?? DEFAULT_SHIM_PATH],
    env: {
      ...runtimeEnv,
      ANI_OS_MCP_URL: url,
      ...(opts.shim?.tokenFile
        ? { ANI_OS_MCP_TOKEN_FILE: opts.shim.tokenFile }
        : { ANI_OS_MCP_TOKEN: opts.token }),
    },
  };

  const claudeCodeConfig = { mcpServers: { [name]: http } };
  const claudeDesktopConfig = { mcpServers: { [name]: stdio } };

  return {
    url,
    claudeCode: {
      config: claudeCodeConfig,
      text: pretty(claudeCodeConfig),
      command: `claude mcp add --transport http ${shq(name)} ${shq(url)} --header ${shq(`Authorization: ${authorization}`)}`,
    },
    claudeDesktop: { config: claudeDesktopConfig, text: pretty(claudeDesktopConfig) },
    http: { config: http, text: pretty(http) },
    stdio: { config: stdio, text: pretty(stdio) },
  };
}
