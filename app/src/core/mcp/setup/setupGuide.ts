/**
 * Setup steps content (DECISIONS §32): AGENTS.md snippet, Codex skill + config, ChatGPT connector steps with the
 * tunnel URL, Claude Code / Desktop config. The text lives in `setup-steps.json` (shape = the jobs domain's
 * `job_setup_steps` rows: key, title, category, sortOrder, body) so it can be seeded there; this module fills the
 * {{PLACEHOLDERS}} with live, NON-secret values (URLs, paths). Tokens are never part of the guide.
 */
import data from './setup-steps.json';
import { DEFAULT_SHIM_COMMAND, DEFAULT_SHIM_PATH } from '../clientConfig';
import { EXAMPLE_REMOTE_HOSTNAME } from '../mcp.prefs';

/** Env var that holds a per-device access token on Codex machines (config.toml `bearer_token_env_var`). */
export const ACCESS_TOKEN_ENV = 'FOUNDER_OS_TOKEN';

export interface SetupStepSource {
  key: string;
  title: string;
  category: string;
  sortOrder: number;
  body: string;
  /** show a Copy button (the body is a config / snippet) */
  copy: boolean;
  lang: string;
}

export interface SetupGuideValues {
  serverName?: string;
  localMcpUrl: string;
  /** null while remote access is off: a hint is shown instead */
  remoteMcpUrl: string | null;
  /** the named-tunnel URL for Codex anywhere (e.g. https://os.example.com/mcp); null = no hostname set */
  stableMcpUrl?: string | null;
  remotePort: number;
  shimCommand?: string;
  shimPath?: string;
  tokenFile: string;
}

export const SETUP_STEPS: SetupStepSource[] = (data as { steps: SetupStepSource[] }).steps;
export const SETUP_GUIDE_VERSION: number = (data as { version: number }).version;

function placeholderValues(v: SetupGuideValues): Record<string, string> {
  const stable = v.stableMcpUrl ?? `https://${EXAMPLE_REMOTE_HOSTNAME}/mcp`;
  return {
    STABLE_MCP_URL: stable,
    REMOTE_HOST: new URL(stable).hostname,
    TOKEN_ENV: ACCESS_TOKEN_ENV,
    SERVER_NAME: v.serverName ?? 'founder-os',
    LOCAL_MCP_URL: v.localMcpUrl,
    REMOTE_MCP_URL: v.remoteMcpUrl ?? '(turn on Remote access in Settings → MCP to get the URL)',
    REMOTE_PORT: String(v.remotePort),
    SHIM_COMMAND: v.shimCommand ?? DEFAULT_SHIM_COMMAND,
    SHIM_PATH: v.shimPath ?? DEFAULT_SHIM_PATH,
    TOKEN_FILE: v.tokenFile,
  };
}

/** Fill the {{PLACEHOLDERS}} of one body (unknown names stay as they are). */
export function fillPlaceholders(body: string, v: SetupGuideValues): string {
  const values = placeholderValues(v);
  return body.replace(/\{\{([A-Z_]+)\}\}/g, (m, k: string) => values[k] ?? m);
}

export function renderSetupGuide(v: SetupGuideValues): SetupStepSource[] {
  return SETUP_STEPS.map((s) => ({ ...s, body: fillPlaceholders(s.body, v) }));
}
