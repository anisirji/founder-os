import { rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { count, isNull } from 'drizzle-orm';
import { defineCommand } from '@core/bus/types';
import { tasks } from '@core/db/schema';
import { mcpApprovals } from '@core/db/tables/mcp';
import { approvalRunCommand, estimateEntities, needsApproval } from '@core/mcp/approvals';
import { createMcpController, setMcpController } from '@core/mcp/controller';
import { setConnectPorts } from '@core/importexport/runtimePort';
import { SPEC_MCP_TOOLS } from '@core/mcp/tools';
import { expectOk, type TestEnv } from '../../helpers/db';
import { connectEnv } from './stubs';

/** test-only bulk command: creates one task per title */
const bulk = defineCommand({
  name: 'test_bulk_tasks',
  description: 'test',
  input: z.object({ titles: z.array(z.string().min(1)).min(1) }),
  output: z.object({ ids: z.array(z.string()) }),
  mutates: true,
  exposeToMcp: true,
  run(ctx, input) {
    return { ids: input.titles.map((title) => ctx.insert(tasks, { title }).id) };
  },
});

let env: TestEnv;
afterEach(() => {
  setMcpController(null);
  env?.close();
});

const liveTasks = () => env.db.select({ n: count() }).from(tasks).where(isNull(tasks.deletedAt)).get()!.n;

describe('MCP pending approvals (DECISIONS §23)', () => {
  it('classifies bulk calls', () => {
    expect(estimateEntities({ ops: [1, 2, 3, 4] })).toBe(4);
    expect(estimateEntities({ title: 'x' })).toBe(1);
    expect(needsApproval({ name: 'apply_schedule', mutates: true, confirm: 'never' }, {})).toBe(true);
    expect(needsApproval({ name: 'x', mutates: true, confirm: 'always' }, {})).toBe(true);
    expect(needsApproval({ name: 'x', mutates: true, confirm: 'never' }, { a: [1, 2, 3] })).toBe(false);
    expect(needsApproval({ name: 'x', mutates: true, confirm: 'never' }, { a: [1, 2, 3, 4] })).toBe(true);
    expect(needsApproval({ name: 'x', mutates: false, confirm: 'always' }, { a: [1, 2, 3, 4] })).toBe(false);
  });

  it('queues a bulk MCP call, applies it on approve as actor mcp, one undo reverts both', async () => {
    env = connectEnv({ extraCommands: [bulk] });
    const run = approvalRunCommand(env.bus);
    const res = await run(
      'test_bulk_tasks',
      { titles: ['a', 'b', 'c', 'd'] },
      { actor: 'mcp', batchId: 'B1' },
    );
    expect(res.ok).toBe(true);
    expect((res as { data: { status: string } }).data.status).toBe('pending_approval');
    expect(liveTasks()).toBe(0);
    expect(env.platform.calls.some((c) => c.fn === 'notify')).toBe(true);
    const pending = expectOk(await env.bus.run('list_mcp_approvals', { status: 'pending' }));
    expect(pending).toHaveLength(1);

    const decided = expectOk(
      await env.bus.run('decide_mcp_approval', { id: pending[0]!.id, decision: 'approve' }),
    );
    expect(decided.approval.status).toBe('approved');
    expect(liveTasks()).toBe(4);
    const second = await env.bus.run('decide_mcp_approval', { id: pending[0]!.id, decision: 'reject' });
    expect(second.ok).toBe(false);

    expectOk(await env.bus.run('undo', {}));
    expect(liveTasks()).toBe(0);
    expect(env.db.select().from(mcpApprovals).get()!.status).toBe('pending');
  });

  it('rejects invalid input immediately and supports reject + undo', async () => {
    env = connectEnv({ extraCommands: [bulk] });
    const run = approvalRunCommand(env.bus);
    const bad = await run('test_bulk_tasks', { titles: [] }, { actor: 'mcp', batchId: 'B2' });
    expect(bad.ok).toBe(false);
    await run('test_bulk_tasks', { titles: ['a', 'b', 'c', 'd', 'e'] }, { actor: 'mcp', batchId: 'B3' });
    const [row] = expectOk(await env.bus.run('list_mcp_approvals', {}));
    const r = expectOk(await env.bus.run('decide_mcp_approval', { id: row!.id, decision: 'reject' }));
    expect(r.approval.status).toBe('rejected');
    expect(liveTasks()).toBe(0);
    expectOk(await env.bus.run('undo', {}));
    expect(env.db.select().from(mcpApprovals).get()!.status).toBe('pending');
    // small calls run directly
    const small = await run('test_bulk_tasks', { titles: ['x'] }, { actor: 'mcp', batchId: 'B4' });
    expect(small.ok).toBe(true);
    expect(liveTasks()).toBe(1);
  });
});

describe('MCP controller + settings commands', () => {
  it('is off by default, starts on 127.0.0.1 with a token when enabled, enforces auth, stops when disabled', async () => {
    env = connectEnv({ extraCommands: [bulk] });
    const ctl = createMcpController({ db: env.db, bus: env.bus, portOverride: 0 });
    setMcpController(ctl);
    env.platform.paths.userData = `/tmp/anios-mcp-test-${process.pid}`;
    await ctl.sync();
    let st = expectOk(await env.bus.run('get_mcp_status', {}));
    expect(st).toMatchObject({ enabled: false, running: false, port: null });

    expectOk(await env.bus.run('set_preference', { key: 'mcp', value: { enabled: true, port: 7457 } }));
    await ctl.sync();
    st = expectOk(await env.bus.run('get_mcp_status', {}));
    expect(st.running).toBe(true);
    expect(st.address).toBe('127.0.0.1');
    expect(st.has_token).toBe(true);
    expect(st.tools).toContain('get_time_report');
    expect(st.tools).toContain('search_history');
    expect(st.tools).not.toContain('test_bulk_tasks'); // only tool-group members (core = SPEC §11, jobs, extended)
    const grouped = st.groups.filter((g) => g.local).flatMap((g) => g.tools);
    expect(st.tools.every((t) => grouped.includes(t))).toBe(true);
    expect(
      st.groups
        .find((g) => g.id === 'core')!
        .tools.every((t) => SPEC_MCP_TOOLS.includes(t as never) || t === 'get_server_info'),
    ).toBe(true);

    let clip = '';
    setConnectPorts({ copyText: (t) => (clip = t) });
    expectOk(await env.bus.run('copy_mcp_client_config', {}));
    const token = /Bearer ([A-Za-z0-9_-]{32,})/.exec(clip)![1]!;
    const post = (auth?: string) =>
      fetch(`http://127.0.0.1:${st.port}/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...(auth ? { authorization: `Bearer ${auth}` } : {}),
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
    expect((await post()).status).toBe(401);
    expect((await post(token)).status).toBe(200);
    expectOk(await env.bus.run('regenerate_mcp_token', {}));
    expect((await post(token)).status).toBe(401);

    expectOk(await env.bus.run('set_preference', { key: 'mcp', value: { enabled: false, port: 7457 } }));
    await ctl.sync();
    expect(expectOk(await env.bus.run('get_mcp_status', {})).running).toBe(false);
    await ctl.stop();
    rmSync(env.platform.paths.userData, { recursive: true, force: true });
  });
});
