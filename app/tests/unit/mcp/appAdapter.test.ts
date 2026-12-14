import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { defineCommand } from '@core/bus/types';
import { projects } from '@core/db/schema';
import { startMcpServer } from '@core/mcp';
import { MCP_TOKEN_SECRET, mcpOptionsFromApp } from '@core/mcp/appAdapter';
import { createTestEnv } from '../../helpers/db';

vi.setConfig({ testTimeout: 20_000 });

const listNames = defineCommand({
  name: 'test_mcp_list_project_names',
  description: 'List project names (test only).',
  input: z.object({}),
  output: z.object({ names: z.array(z.string()) }),
  mutates: false,
  exposeToMcp: true,
  run(ctx) {
    return {
      names: ctx.db
        .select()
        .from(projects)
        .all()
        .map((p) => p.name),
    };
  },
});

describe('MCP app adapter', () => {
  it('serves exposeToMcp commands from the bus with the secret token', async () => {
    const env = createTestEnv({ extraCommands: [listNames] });
    env.platform.secrets.set(MCP_TOKEN_SECRET, 'tok');
    const opts = mcpOptionsFromApp({ db: env.db, bus: env.bus, version: '0.0.0' });
    expect(opts.port).toBe(7457);
    const server = await startMcpServer({ ...opts, port: 0 });
    try {
      // Domain commands with exposeToMcp join the list as they land; only exposeToMcp ones may appear.
      expect(server.toolNames).toContain('test_mcp_list_project_names');
      const exposed = env.bus
        .list()
        .filter((c) => c.exposeToMcp)
        .map((c) => c.name);
      expect([...server.toolNames].sort()).toEqual(exposed.sort());
      const call = (token: string) =>
        fetch(server.url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'test_mcp_list_project_names', arguments: {} },
          }),
        });
      expect((await call('wrong')).status).toBe(401);
      const res = await call('tok');
      expect(res.status).toBe(200);
      const body = (await res.json()) as { result: { structuredContent: { data: { names: string[] } } } };
      expect(body.result.structuredContent.data.names).toContain('Career');
    } finally {
      await server.stop();
      env.close();
    }
  });
});
