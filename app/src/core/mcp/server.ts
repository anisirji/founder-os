import {
  createServer,
  type IncomingMessage,
  type Server as HttpServer,
  type ServerResponse,
} from 'node:http';
import { randomUUID } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import { isAllowedHost, isAllowedOrigin, isLoopbackAddress, parseBearer, tokensEqual } from './security.js';
import { buildToolTable, callTool, errText, SPEC_MCP_TOOLS, type ToolEntry } from './tools.js';
import {
  silentLogger,
  type McpCommandDef,
  type McpLogger,
  type RunCommand,
  type TokenGetter,
} from './types.js';

export const DEFAULT_MCP_PORT = 7457;
export const MCP_HOST = '127.0.0.1';
export const MCP_PATH = '/mcp';

export interface StartMcpServerOptions {
  /** TCP port on 127.0.0.1. Default 7457. Use 0 for a random free port (tests). */
  port?: number;
  /** Returns the current bearer token. Called on every request, so a rotated token applies at once. No token → every request gets 401. */
  getToken: TokenGetter;
  /** The command registry. Only entries with `exposeToMcp: true` become tools. Read once at start. */
  commands: Iterable<McpCommandDef>;
  /** The command bus. Called with `{ actor: 'mcp', batchId }`. */
  runCommand: RunCommand;
  /** Batch id generator (the app passes `ulid`). Default: crypto.randomUUID. */
  newBatchId?: () => string;
  logger?: McpLogger;
  serverInfo?: { name?: string; version?: string };
  /** Optional text sent to clients on initialize. */
  instructions?: string;
  /** Max request body. Default 1 MiB. */
  maxBodyBytes?: number;
  /** Per-request tool filter (tool groups, DECISIONS §32). Null/undefined = every exposed tool. */
  toolFilter?: () => ReadonlySet<string> | null;
}

export interface McpServerHandle {
  port: number;
  url: string;
  /** Tools visible right now (after the tool filter). */
  readonly toolNames: string[];
  stop(): Promise<void>;
}

export class McpPortInUseError extends Error {
  readonly code = 'EADDRINUSE';
  constructor(readonly port: number) {
    super(
      `MCP server could not start: port ${port} on ${MCP_HOST} is already in use ` +
        `(another Founder OS instance or another app). Pick a different MCP port in Settings.`,
    );
    this.name = 'McpPortInUseError';
  }
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function sendError(
  res: ServerResponse,
  status: number,
  message: string,
  headers: Record<string, string> = {},
): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  const body = JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null });
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
  res.end(body);
}

export function readJsonBody(req: IncomingMessage, limit: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let failed = false;
    req.on('data', (chunk: Buffer) => {
      if (failed) return;
      size += chunk.length;
      if (size > limit) {
        failed = true;
        reject(new HttpError(413, `Request body larger than ${limit} bytes`));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (failed) return;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'Parse error: body is not valid JSON'));
      }
    });
    req.on('error', (err) => {
      if (!failed) reject(err);
    });
  });
}

export interface McpProtocolOptions {
  commands: Iterable<McpCommandDef>;
  runCommand: RunCommand;
  newBatchId?: () => string;
  logger?: McpLogger;
  serverInfo?: { name?: string; version?: string };
  instructions?: string;
}

/** Shared MCP protocol handling (tool table + one stateless Streamable HTTP exchange per POST). */
export interface McpProtocol {
  table: Map<string, ToolEntry>;
  /** Serve one JSON-RPC POST. `allowed` limits the visible/callable tools (null = every exposed tool). */
  handle(
    req: IncomingMessage,
    res: ServerResponse,
    body: unknown,
    allowed: ReadonlySet<string> | null,
    runCommand?: RunCommand,
  ): Promise<void>;
  closeAll(): Promise<void>;
}

export function createMcpProtocol(opts: McpProtocolOptions): McpProtocol {
  const logger = opts.logger ?? silentLogger;
  const newBatchId = opts.newBatchId ?? randomUUID;
  const serverInfo = {
    name: opts.serverInfo?.name ?? 'founder-os',
    version: opts.serverInfo?.version ?? '0.1.0',
  };
  const table: Map<string, ToolEntry> = buildToolTable(opts.commands);
  const active = new Set<{ server: Server; transport: StreamableHTTPServerTransport }>();

  /** Stateless Streamable HTTP: a fresh protocol Server + transport per POST (SDK-recommended for stateless). */
  function protocolServer(allowed: ReadonlySet<string> | null, runCommand: RunCommand): Server {
    const server = new Server(serverInfo, {
      capabilities: { tools: { listChanged: false } },
      ...(opts.instructions ? { instructions: opts.instructions } : {}),
    });
    const visible = (name: string) => allowed === null || allowed.has(name);
    server.setRequestHandler(ListToolsRequestSchema, () => ({
      tools: [...table.values()].filter((e) => visible(e.def.name)).map((e) => e.tool),
    }));
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const entry = table.get(request.params.name);
      if (!entry || !visible(entry.def.name))
        throw new McpError(ErrorCode.InvalidParams, `Unknown tool: ${request.params.name}`);
      return callTool(entry, request.params.arguments, { runCommand, newBatchId, logger });
    });
    return server;
  }

  return {
    table,
    async handle(req, res, body, allowed, runCommand) {
      const server = protocolServer(allowed, runCommand ?? opts.runCommand);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      const pair = { server, transport };
      active.add(pair);
      res.on('close', () => {
        active.delete(pair);
        void transport.close().catch(() => {});
        void server.close().catch(() => {});
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    },
    async closeAll() {
      await Promise.allSettled([...active].flatMap((p) => [p.transport.close(), p.server.close()]));
      active.clear();
    },
  };
}

export async function startMcpServer(opts: StartMcpServerOptions): Promise<McpServerHandle> {
  const port = opts.port ?? DEFAULT_MCP_PORT;
  const logger = opts.logger ?? silentLogger;
  const maxBodyBytes = opts.maxBodyBytes ?? 1024 * 1024;

  const protocol = createMcpProtocol(opts);
  const table = protocol.table;
  const missing = SPEC_MCP_TOOLS.filter((n) => !table.has(n));
  if (missing.length) logger.warn('MCP: spec tools not exposed by the registry', { missing });
  const toolNames = () => {
    const allowed = opts.toolFilter?.() ?? null;
    return [...table.keys()].filter((n) => allowed === null || allowed.has(n));
  };

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // 1. Network-level checks (before auth, so a browser page never learns anything).
    if (!isLoopbackAddress(req.socket.remoteAddress)) {
      logger.warn('MCP: rejected non-loopback client', { remote: req.socket.remoteAddress });
      return sendError(res, 403, 'Forbidden: loopback clients only');
    }
    if (!isAllowedHost(req.headers.host)) {
      logger.warn('MCP: rejected bad Host header', { host: req.headers.host });
      return sendError(res, 403, 'Forbidden: bad Host header');
    }
    if (!isAllowedOrigin(req.headers.origin)) {
      logger.warn('MCP: rejected bad Origin', { origin: req.headers.origin });
      return sendError(res, 403, 'Forbidden: bad Origin');
    }

    const path = new URL(req.url ?? '/', `http://${MCP_HOST}`).pathname;
    if (path !== MCP_PATH) return sendError(res, 404, 'Not found');

    // 2. Bearer token.
    const presented = parseBearer(req.headers.authorization);
    const expected = await opts.getToken();
    if (!presented || !expected || !tokensEqual(presented, expected)) {
      logger.warn('MCP: rejected request with missing or wrong token');
      return sendError(res, 401, 'Unauthorized: missing or invalid bearer token', {
        'www-authenticate': 'Bearer realm="founder-os"',
      });
    }

    // 3. Stateless server: only POST carries messages. GET (SSE stream) and DELETE (session end) are not offered.
    if (req.method !== 'POST') {
      return sendError(res, 405, 'Method not allowed', { allow: 'POST' });
    }

    const body = await readJsonBody(req, maxBodyBytes);
    await protocol.handle(req, res, body, opts.toolFilter?.() ?? null);
  }

  const http: HttpServer = createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      if (err instanceof HttpError) return sendError(res, err.status, err.message);
      logger.error('MCP: request failed', { error: errText(err) });
      sendError(res, 500, 'Internal server error');
    });
  });
  http.requestTimeout = 60_000;
  http.headersTimeout = 15_000;

  await new Promise<void>((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      http.off('listening', onListening);
      reject(err.code === 'EADDRINUSE' ? new McpPortInUseError(port) : err);
    };
    const onListening = () => {
      http.off('error', onError);
      resolve();
    };
    http.once('error', onError);
    http.once('listening', onListening);
    http.listen(port, MCP_HOST);
  });
  http.on('error', (err) => logger.error('MCP: HTTP server error', { error: errText(err) }));

  const address = http.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  const url = `http://${MCP_HOST}:${actualPort}${MCP_PATH}`;
  logger.info('MCP server listening', { url, tools: table.size });

  let stopping: Promise<void> | null = null;
  return {
    port: actualPort,
    url,
    get toolNames() {
      return toolNames();
    },
    stop() {
      stopping ??= (async () => {
        const closed = new Promise<void>((resolve) => http.close(() => resolve()));
        await protocol.closeAll();
        http.closeAllConnections();
        await closed;
        logger.info('MCP server stopped', { url });
      })();
      return stopping;
    },
  };
}
