import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * Extension point of the remote listener (the port the Cloudflare tunnel forwards to). Another module (the web
 * version, `src/core/web`) can serve extra paths on the same public hostname without the MCP code knowing about
 * it. The hook runs after the loopback + Host checks and before anything else; it returns true when it answered
 * the request, false to let the MCP / OAuth routes handle it (it must return false for `/mcp`, `/oauth/*` and
 * `/.well-known/*`).
 */
export type RemoteHttpHook = (
  req: IncomingMessage,
  res: ServerResponse,
  ctx: { publicUrl: string },
) => Promise<boolean>;

let hook: RemoteHttpHook | null = null;
export const setRemoteHttpHook = (h: RemoteHttpHook | null) => void (hook = h);
export const remoteHttpHook = (): RemoteHttpHook | null => hook;
