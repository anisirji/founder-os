import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { JSONRPCMessage, RequestId } from '@modelcontextprotocol/sdk/types.js';
import type { Readable, Writable } from 'node:stream';
import { isLoopbackHostname } from '../security.js';

export interface ShimOptions {
  /** The Founder OS MCP endpoint. Must be loopback, so the token is never sent off the machine. */
  url: string;
  /** Called on every HTTP request, so a rotated token in the token file is picked up without a restart. */
  getToken: () => string;
  stdin?: Readable;
  stdout?: Writable;
  /** Diagnostics go to stderr; stdout is reserved for the protocol. */
  log?: (message: string) => void;
}

export interface ShimHandle {
  close(): Promise<void>;
  /** Resolves when stdin closes (the client went away). */
  closed: Promise<void>;
}

function isRequest(m: JSONRPCMessage): m is JSONRPCMessage & { id: RequestId; method: string } {
  return 'method' in m && 'id' in m && m.id !== undefined;
}

export function friendlyError(err: unknown, url: string): string {
  if (err instanceof StreamableHTTPError) {
    if (err.code === 401)
      return 'Founder OS rejected the MCP token. Copy the client config again from Founder OS → Settings → MCP.';
    if (err.code === 403)
      return 'Founder OS refused the request (Origin/Host check). Use the URL shown in Founder OS → Settings → MCP.';
    if (err.code === 404)
      return `No MCP endpoint at ${url}. Check the URL/port in Founder OS → Settings → MCP.`;
  }
  const e = err as { message?: string; cause?: { code?: string } } | undefined;
  const code = e?.cause?.code;
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || /fetch failed/i.test(e?.message ?? '')) {
    return `Founder OS is not reachable at ${url}. Open Founder OS and turn on Settings → MCP server.`;
  }
  return `Founder OS MCP bridge error: ${e?.message ?? String(err)}`;
}

/**
 * Transparent stdio ⇄ Streamable HTTP bridge. Every JSON-RPC message from the stdio client is POSTed to the
 * Founder OS server and every reply is written back. Requests that cannot be delivered get a JSON-RPC error
 * reply so the client shows a useful message instead of hanging.
 */
export async function runShim(opts: ShimOptions): Promise<ShimHandle> {
  const log = opts.log ?? ((m: string) => process.stderr.write(`[founder-os-mcp] ${m}\n`));
  const endpoint = new URL(opts.url);
  if (endpoint.protocol !== 'http:' || !isLoopbackHostname(endpoint.hostname)) {
    throw new Error(`founder-os-mcp only connects to a loopback http URL (got ${opts.url})`);
  }

  const stdin = opts.stdin ?? process.stdin;
  const stdio = new StdioServerTransport(stdin, opts.stdout ?? process.stdout);
  const http = new StreamableHTTPClientTransport(endpoint, {
    fetch: (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set('authorization', `Bearer ${opts.getToken()}`);
      return fetch(input, { ...init, headers });
    },
  });

  const pendingInitialize = new Set<RequestId>();
  let closing = false;
  let resolveClosed!: () => void;
  const closed = new Promise<void>((r) => (resolveClosed = r));

  const close = async () => {
    if (closing) return;
    closing = true;
    await Promise.allSettled([http.close(), stdio.close()]);
    resolveClosed();
  };

  http.onmessage = (message) => {
    if ('result' in message && pendingInitialize.has(message.id)) {
      pendingInitialize.delete(message.id);
      const version = (message.result as { protocolVersion?: unknown }).protocolVersion;
      if (typeof version === 'string') http.setProtocolVersion(version);
    }
    stdio.send(message).catch((err: unknown) => log(`stdout write failed: ${String(err)}`));
  };
  http.onerror = (err) => {
    if (!closing) log(friendlyError(err, opts.url));
  };

  stdio.onmessage = (message) => {
    if (isRequest(message) && message.method === 'initialize') pendingInitialize.add(message.id);
    let sending: Promise<void>;
    try {
      sending = http.send(message);
    } catch (err) {
      sending = Promise.reject(err);
    }
    sending.catch((err: unknown) => {
      if (!isRequest(message)) return; // notifications/responses have nobody to answer
      pendingInitialize.delete(message.id);
      const reply: JSONRPCMessage = {
        jsonrpc: '2.0',
        id: message.id,
        error: { code: -32000, message: friendlyError(err, opts.url) },
      };
      stdio.send(reply).catch(() => {});
    });
  };
  stdio.onerror = (err) => log(`stdin error: ${err.message}`);
  stdio.onclose = () => void close();
  stdin.once('end', () => void close());
  stdin.once('close', () => void close());

  await http.start();
  await stdio.start();
  return { close, closed };
}
