import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { McpPortInUseError, startMcpServer, type McpServerHandle } from '@core/mcp/server.js';
import { commands, fakeRunCommand, initializeBody, raw, TOKEN } from './helpers.js';

vi.setConfig({ testTimeout: 20_000 });

const auth = { authorization: `Bearer ${TOKEN}` };

let server: McpServerHandle;
const fake = fakeRunCommand();
let batchCounter = 0;

beforeAll(async () => {
  server = await startMcpServer({
    port: 0,
    getToken: () => TOKEN,
    commands,
    runCommand: fake.run,
    newBatchId: () => `batch-${++batchCounter}`,
  });
});
afterAll(async () => {
  await server.stop();
});

async function connectClient(headers: Record<string, string> = auth) {
  const client = new Client({ name: 'test', version: '0' });
  const transport = new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers } });
  await client.connect(transport);
  return client;
}

describe('HTTP security', () => {
  it('binds to 127.0.0.1 and reports the URL', () => {
    expect(server.url).toBe(`http://127.0.0.1:${server.port}/mcp`);
    expect(server.port).toBeGreaterThan(0);
  });

  it('rejects a request with no token (401)', async () => {
    const res = await raw(server.port, { body: initializeBody });
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toMatch(/^Bearer/);
  });

  it('rejects a wrong token (401), including a prefix of the right one', async () => {
    for (const t of ['wrong', TOKEN.slice(0, -1), `${TOKEN}x`, '']) {
      const res = await raw(server.port, { body: initializeBody, headers: { authorization: `Bearer ${t}` } });
      expect(res.status).toBe(401);
    }
    const basic = await raw(server.port, {
      body: initializeBody,
      headers: { authorization: `Basic ${TOKEN}` },
    });
    expect(basic.status).toBe(401);
  });

  it('rejects a non-loopback Origin (403) even with a valid token', async () => {
    for (const origin of [
      'http://evil.example',
      'https://evil.example:7457',
      'null',
      'file://',
      'http://127.0.0.1.evil.example',
    ]) {
      const res = await raw(server.port, { body: initializeBody, headers: { ...auth, origin } });
      expect(res.status, origin).toBe(403);
    }
  });

  it('rejects a DNS-rebinding Host header (403)', async () => {
    const res = await raw(server.port, {
      body: initializeBody,
      headers: { ...auth, host: `evil.example:${server.port}` },
    });
    expect(res.status).toBe(403);
  });

  it('accepts a loopback Origin with a valid token', async () => {
    for (const origin of ['http://localhost:3000', 'http://127.0.0.1', 'http://[::1]:8080']) {
      const res = await raw(server.port, { body: initializeBody, headers: { ...auth, origin } });
      expect(res.status, origin).toBe(200);
      expect(JSON.parse(res.body).result.serverInfo.name).toBe('founder-os');
    }
  });

  it('returns 404 off /mcp, 405 for GET, 400 for bad JSON, 413 for huge bodies', async () => {
    expect((await raw(server.port, { path: '/other', body: initializeBody, headers: auth })).status).toBe(
      404,
    );
    expect((await raw(server.port, { method: 'GET', headers: auth })).status).toBe(405);
    expect((await raw(server.port, { body: '{not json', headers: auth })).status).toBe(400);
    const big = { ...initializeBody, pad: 'x'.repeat(1024 * 1024 + 10) };
    expect((await raw(server.port, { body: big, headers: auth })).status).toBe(413);
  });

  it('rejects everything when no token is configured', async () => {
    const s = await startMcpServer({ port: 0, getToken: () => null, commands, runCommand: fake.run });
    try {
      const res = await raw(s.port, { body: initializeBody, headers: { authorization: 'Bearer null' } });
      expect(res.status).toBe(401);
    } finally {
      await s.stop();
    }
  });

  it('picks up a rotated token on the next request', async () => {
    let current = 'first-token';
    const s = await startMcpServer({ port: 0, getToken: () => current, commands, runCommand: fake.run });
    try {
      expect(
        (await raw(s.port, { body: initializeBody, headers: { authorization: 'Bearer first-token' } }))
          .status,
      ).toBe(200);
      current = 'second-token';
      expect(
        (await raw(s.port, { body: initializeBody, headers: { authorization: 'Bearer first-token' } }))
          .status,
      ).toBe(401);
      expect(
        (await raw(s.port, { body: initializeBody, headers: { authorization: 'Bearer second-token' } }))
          .status,
      ).toBe(200);
    } finally {
      await s.stop();
    }
  });
});

describe('tools', () => {
  it('lists only commands with exposeToMcp: true, with JSON Schema inputs', async () => {
    const client = await connectClient();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['create_task', 'explode', 'get_day_plan', 'weird']);
    const create = tools.find((t) => t.name === 'create_task')!;
    expect(create.description).toBe('Create a task');
    expect(create.inputSchema).toMatchObject({
      type: 'object',
      properties: { title: { type: 'string', minLength: 1 }, estimate_min: { type: 'integer' } },
      required: ['title'],
    });
    expect(create.annotations?.readOnlyHint).toBe(false);
    const plan = tools.find((t) => t.name === 'get_day_plan')!;
    expect(plan.description).toBe('Get the plan for one day');
    expect(plan.annotations?.readOnlyHint).toBe(true);
    await client.close();
  });

  it('routes a call to runCommand with actor mcp and a new batchId per call', async () => {
    const client = await connectClient();
    fake.calls.length = 0;
    const r1 = await client.callTool({
      name: 'create_task',
      arguments: { title: 'Fix Learning login', estimate_min: 90 },
    });
    const r2 = await client.callTool({ name: 'create_task', arguments: { title: 'Second' } });
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[0]).toMatchObject({
      name: 'create_task',
      input: { title: 'Fix Learning login', estimate_min: 90 },
    });
    expect(fake.calls.every((c) => c.ctx.actor === 'mcp')).toBe(true);
    expect(fake.calls[0]!.ctx.batchId).not.toBe(fake.calls[1]!.ctx.batchId);

    expect(r1.isError).toBeFalsy();
    expect(r1.structuredContent).toEqual({
      data: { id: 'T1', title: 'Fix Learning login', created_at: '2026-12-14T10:00:00.000Z' },
      batchId: fake.calls[0]!.ctx.batchId,
      changeCount: 1,
      undoToken: fake.calls[0]!.ctx.batchId,
    });
    const text = (r1.content as { type: string; text: string }[])[0]!;
    expect(text.type).toBe('text');
    expect(JSON.parse(text.text)).toEqual(r1.structuredContent);
    expect((r2.structuredContent as { data: { title: string } }).data.title).toBe('Second');
    await client.close();
  });

  it('wraps non-object data so structuredContent is always an object', async () => {
    const client = await connectClient();
    const r = await client.callTool({ name: 'get_day_plan', arguments: { date: '2026-12-14' } });
    expect(r.structuredContent).toMatchObject({ data: [{ id: 'B1' }], changeCount: 0 });
    await client.close();
  });

  it('maps command errors to tool errors (isError) with code, message and field', async () => {
    const client = await connectClient();
    const v = await client.callTool({ name: 'create_task', arguments: {} });
    expect(v.isError).toBe(true);
    expect(v.structuredContent).toEqual({
      error: { code: 'VALIDATION', message: 'title is required', field: 'title' },
    });
    expect((v.content as { text: string }[])[0]!.text).toBe('VALIDATION: title is required (field: title)');

    const c = await client.callTool({ name: 'create_task', arguments: { title: 'dup' } });
    expect(c.isError).toBe(true);
    expect(c.structuredContent).toEqual({ error: { code: 'CONFLICT', message: 'Task already exists' } });
    await client.close();
  });

  it('turns thrown errors and malformed results into INTERNAL_ERROR without leaking details', async () => {
    const client = await connectClient();
    const boom = await client.callTool({ name: 'explode', arguments: {} });
    expect(boom.isError).toBe(true);
    expect((boom.structuredContent as { error: { code: string } }).error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(boom)).not.toContain('secret stack detail');
    const weird = await client.callTool({ name: 'weird', arguments: {} });
    expect((weird.structuredContent as { error: { code: string } }).error.code).toBe('INTERNAL_ERROR');
    await client.close();
  });

  it('refuses unknown and unexposed tools without calling runCommand', async () => {
    const client = await connectClient();
    fake.calls.length = 0;
    await expect(client.callTool({ name: 'delete_block', arguments: { id: 'x' } })).rejects.toThrow(
      /Unknown tool/,
    );
    await expect(client.callTool({ name: 'undo', arguments: { batchId: 'x' } })).rejects.toThrow(
      /Unknown tool/,
    );
    expect(fake.calls).toHaveLength(0);
    await client.close();
  });
});

describe('lifecycle', () => {
  it('fails clearly when the port is in use', async () => {
    const err = await startMcpServer({
      port: server.port,
      getToken: () => TOKEN,
      commands,
      runCommand: fake.run,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(McpPortInUseError);
    expect((err as Error).message).toContain(`port ${server.port}`);
    expect((err as McpPortInUseError).code).toBe('EADDRINUSE');
  });

  it('stop() frees the port and is idempotent', async () => {
    const s = await startMcpServer({ port: 0, getToken: () => TOKEN, commands, runCommand: fake.run });
    // Keep a client connected (keep-alive socket) while stopping.
    const client = new Client({ name: 't', version: '0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(s.url), { requestInit: { headers: auth } }),
    );
    await Promise.all([s.stop(), s.stop()]);
    await expect(raw(s.port, { body: initializeBody, headers: auth })).rejects.toThrow();
    const again = await startMcpServer({
      port: s.port,
      getToken: () => TOKEN,
      commands,
      runCommand: fake.run,
    });
    await again.stop();
    await client.close().catch(() => {});
  });

  it('rejects registries with non-object inputs or duplicate names', async () => {
    const { z } = await import('zod');
    const bad = [{ name: 'x', input: z.string(), mutates: false, exposeToMcp: true }];
    await expect(
      startMcpServer({ port: 0, getToken: () => TOKEN, commands: bad, runCommand: fake.run }),
    ).rejects.toThrow(/must be a z.object/);
    const dup = [commands[0]!, commands[0]!];
    await expect(
      startMcpServer({ port: 0, getToken: () => TOKEN, commands: dup, runCommand: fake.run }),
    ).rejects.toThrow(/duplicate/);
  });
});
