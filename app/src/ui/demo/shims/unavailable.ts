/**
 * Browser demo build only (vite.demo.config.mts): stand-in for Node-only modules (fs, http, child_process, the
 * Google / MCP / passkey server SDKs…). Importing is fine; calling anything throws, so the few commands that need
 * the file system or the network fail with a normal command error ("not available in the live demo").
 */
const unavailable = (): never => {
  throw new Error('Not available in the live demo');
};
const stub: Record<string, unknown> = new Proxy(unavailable, {
  get: (_t, prop) => (prop === 'then' ? undefined : unavailable),
  apply: unavailable,
  construct: unavailable,
}) as unknown as Record<string, unknown>;
export default stub;
export const existsSync = () => false;
export const constants = {};
