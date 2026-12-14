import type { Db } from '../../db/client';
import { getMcpController, tokenFilePath } from '../../mcp/controller';
import { DEFAULT_MCP_PORT, MCP_HOST, MCP_PATH } from '../../mcp/server';
import { renderSetupGuide, type SetupGuideValues } from '../../mcp/setup/setupGuide';
import { getPreference } from '../../preferences/read';

/** The stable remote MCP URL from the named-tunnel hostname (https://os.example.com/mcp), whether or not it is on. */
export function stableRemoteMcpUrl(db: Db): string | null {
  const host = getPreference(db, 'mcp.remote').hostname;
  return host ? `https://${host}${MCP_PATH}` : null;
}

/** Live, non-secret values for the setup guide's {{PLACEHOLDERS}} (URLs, ports, paths). */
export function setupGuideValues(db: Db): SetupGuideValues {
  const st = getMcpController()?.status();
  const port = st?.port ?? getPreference(db, 'mcp').port ?? DEFAULT_MCP_PORT;
  const remote = getPreference(db, 'mcp.remote');
  const stable = stableRemoteMcpUrl(db);
  return {
    localMcpUrl: `http://${MCP_HOST}:${port}${MCP_PATH}`,
    remoteMcpUrl: st?.remote.mcp_url ?? (remote.mode === 'named' ? stable : null),
    stableMcpUrl: stable,
    remotePort: getPreference(db, 'mcp.remote').port,
    tokenFile: tokenFilePath(),
  };
}

export function currentSetupGuide(db: Db) {
  return renderSetupGuide(setupGuideValues(db));
}
