import { CommandError } from '../../bus/types';
import { getMcpController } from '../../mcp/controller';
import { AccessTokenError, type AccessTokenService } from '../../mcp/remote/accessTokens';
import type { OAuthService } from '../../mcp/remote/oauth';

/** The running OAuth service (owned by the MCP controller). */
export function oauthService(): OAuthService {
  const ctl = getMcpController();
  if (!ctl) throw new CommandError('unavailable', 'The MCP service is not running');
  return ctl.oauth;
}

/** The per-device access token service (owned by the MCP controller). */
export function accessTokenService(): AccessTokenService {
  const ctl = getMcpController();
  if (!ctl) throw new CommandError('unavailable', 'The MCP service is not running');
  return ctl.accessTokens;
}

/** Map service validation errors to command errors. */
export function asCommandError(e: unknown): never {
  if (e instanceof AccessTokenError)
    throw new CommandError(e.code === 'limit' ? 'conflict' : e.code, e.message, e.field);
  throw e;
}
