import { request } from 'node:http';
import { z } from 'zod';
import type { CommandResult, McpCommandDef, McpRunContext } from '@core/mcp/types.js';

export const TOKEN = 'test-token-0123456789abcdefghijklmnopqrstuv';

export const commands: McpCommandDef[] = [
  {
    name: 'create_task',
    description: 'Create a task',
    input: z.object({ title: z.string().min(1), estimate_min: z.number().int().positive().optional() }),
    mutates: true,
    exposeToMcp: true,
  },
  {
    name: 'get_day_plan',
    input: z.object({ date: z.string() }).describe('Get the plan for one day'),
    mutates: false,
    exposeToMcp: true,
  },
  { name: 'explode', input: z.object({}), mutates: true, exposeToMcp: true },
  { name: 'weird', input: z.object({}), mutates: false, exposeToMcp: true },
  // Not exposed:
  { name: 'delete_block', input: z.object({ id: z.string() }), mutates: true },
  { name: 'undo', input: z.object({ batchId: z.string() }), mutates: true, exposeToMcp: false },
];

export interface Call {
  name: string;
  input: unknown;
  ctx: McpRunContext;
}

export function fakeRunCommand() {
  const calls: Call[] = [];
  const run = async (name: string, input: unknown, ctx: McpRunContext): Promise<CommandResult> => {
    calls.push({ name, input, ctx });
    if (name === 'explode') throw new Error('secret stack detail');
    if (name === 'weird') return { nope: true } as unknown as CommandResult;
    if (name === 'create_task') {
      const parsed = commands[0]!.input.safeParse(input);
      if (!parsed.success) {
        return { ok: false, error: { code: 'VALIDATION', message: 'title is required', field: 'title' } };
      }
      const data = parsed.data as { title: string };
      if (data.title === 'dup')
        return { ok: false, error: { code: 'CONFLICT', message: 'Task already exists' } };
      return {
        ok: true,
        data: { id: 'T1', title: data.title, created_at: new Date('2026-12-14T10:00:00Z') },
        changes: [{ entity: 'tasks' }],
        undoToken: ctx.batchId,
      };
    }
    return { ok: true, data: [{ id: 'B1' }], changes: [] };
  };
  return { calls, run };
}

export const initializeBody = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'raw', version: '0' } },
};

export interface RawResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** Raw HTTP so tests control Host/Origin/Authorization exactly. */
export function raw(
  port: number,
  opts: { method?: string; path?: string; headers?: Record<string, string>; body?: unknown } = {},
): Promise<RawResponse> {
  const payload =
    opts.body === undefined
      ? undefined
      : typeof opts.body === 'string'
        ? opts.body
        : JSON.stringify(opts.body);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        method: opts.method ?? 'POST',
        path: opts.path ?? '/mcp',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...opts.headers,
        },
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}
