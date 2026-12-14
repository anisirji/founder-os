import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { defineCommand, type AnyCommand } from '@core/bus/types';
import { createMcpController, setMcpController, type McpController } from '@core/mcp/controller';
import { ALWAYS_MCP_TOOLS, EXTENDED_TOOLS, groupMembers, NEVER_MCP, toolsForGroups } from '@core/mcp/groups';
import { SPEC_MCP_TOOLS } from '@core/mcp/tools';
import { renderSetupGuide, SETUP_STEPS } from '@core/mcp/setup/setupGuide';
import { setConnectPorts } from '@core/importexport/runtimePort';
import { createTestEnv, expectOk, type TestEnv } from '../../helpers/db';
import { alive, fakeBinary, fakeSpawn, launches, waitFor } from './fakeTunnel';
import { raw } from './helpers';

vi.setConfig({ testTimeout: 20_000 });

const jobsTool = {
  ...defineCommand({
    name: 'test_jobs_briefing',
    description: 'jobs group test tool',
    input: z.object({}),
    output: z.object({ ok: z.literal(true) }),
    mutates: false,
    exposeToAi: false,
    run: () => ({ ok: true as const }),
  }),
  mcpGroup: 'jobs',
} as AnyCommand;
/** A dangerous command that (wrongly) claims a group: must never become a tool. */
const sneaky = {
  ...defineCommand({
    name: 'set_secret',
    description: 'x',
    input: z.object({}),
    output: z.object({}),
    mutates: false,
    exposeToAi: false,
    run: () => ({}),
  }),
  mcpGroup: 'jobs',
} as AnyCommand;

describe('tool groups', () => {
  it('core = SPEC tools, jobs = mcpGroup flag (+ setup guide), extended = curated; never-MCP commands excluded', () => {
    const env = createTestEnv({ extraCommands: [jobsTool] });
    try {
      const cmds = env.bus.list().map((c) => env.bus.get(c.name)! as AnyCommand & { mcpGroup?: unknown });
      const m = groupMembers([...cmds, sneaky]);
      expect(m.core.length).toBeGreaterThan(0);
      const always = ALWAYS_MCP_TOOLS as readonly string[];
      expect(
        m.core.every((n) => (SPEC_MCP_TOOLS as readonly string[]).includes(n) || always.includes(n)),
      ).toBe(true);
      // get_server_info (connection check) is in every group, so any authenticated client can call it.
      for (const g of ['core', 'jobs', 'extended'] as const) expect(m[g]).toContain('get_server_info');
      expect(m.jobs).toEqual(expect.arrayContaining(['test_jobs_briefing', 'get_setup_guide']));
      expect(m.jobs).not.toContain('set_secret');
      expect(
        m.extended.every((n) => (EXTENDED_TOOLS as readonly string[]).includes(n) || always.includes(n)),
      ).toBe(true);
      expect(m.extended).toContain('list_tasks');
      for (const n of Object.values(m).flat()) expect(NEVER_MCP.has(n)).toBe(false);
      for (const admin of [
        'decide_mcp_oauth_request',
        'decide_mcp_approval',
        'revoke_mcp_oauth_client',
        'undo',
      ])
        expect(Object.values(m).flat()).not.toContain(admin);
      expect([...toolsForGroups(m, ['jobs'])].sort()).toEqual([...m.jobs].sort());
      expect(toolsForGroups(m, []).size).toBe(0);
    } finally {
      env.close();
    }
  });
});

describe('MCP controller: groups per connection + remote access with a fake cloudflared', () => {
  let env: TestEnv;
  let ctl: McpController;
  let dir: string;
  afterEach(async () => {
    await ctl?.stop();
    setMcpController(null);
    env?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function setup(o: { binary?: null } = {}) {
    env = createTestEnv({ extraCommands: [jobsTool] });
    dir = mkdtempSync(join(tmpdir(), 'anios-remote-'));
    env.platform.paths.userData = dir;
    ctl = createMcpController({
      db: env.db,
      bus: env.bus,
      portOverride: 0,
      remotePortOverride: 0,
      tunnelBinary: o.binary === null ? null : fakeBinary(),
      spawn: fakeSpawn({ FAKE_CF_LOG: join(dir, 'launches.jsonl') }),
    });
    setMcpController(ctl);
  }
  const setPref = async (key: string, value: unknown) => {
    expectOk(await env.bus.run('set_preference', { key, value } as never));
    await ctl.sync();
  };

  it('local tools follow mcp.groups.local; the local bearer path is unchanged', async () => {
    setup();
    await setPref('mcp', { enabled: true, port: 7457 });
    let st = expectOk(await env.bus.run('get_mcp_status', {}));
    expect(st.tools).toContain('test_jobs_briefing');
    expect(st.tools).toContain('get_day_plan');
    expect(st.groups.map((g) => [g.id, g.local, g.remote])).toEqual([
      ['core', true, true],
      ['jobs', true, true],
      ['extended', false, false],
    ]);
    await setPref('mcp.groups', { local: ['core', 'extended'], remote: ['core'] });
    st = expectOk(await env.bus.run('get_mcp_status', {}));
    expect(st.tools).not.toContain('test_jobs_briefing');
    expect(st.tools).toContain('list_tasks');

    // Local requests still use the bearer token (no OAuth), and see only local groups.
    let clip = '';
    setConnectPorts({ copyText: (t) => (clip = t) });
    expectOk(await env.bus.run('copy_mcp_client_config', {}));
    const token = /Bearer ([A-Za-z0-9_-]{32,})/.exec(clip)![1]!;
    const res = await raw(st.port!, {
      body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const names = (JSON.parse(res.body).result.tools as Array<{ name: string }>).map((t) => t.name);
    expect(names).toContain('list_tasks');
    expect(names).not.toContain('test_jobs_briefing');
    // The tunnel hostname is never accepted on the local listener.
    const viaTunnelHost = await raw(st.port!, {
      body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
      headers: { authorization: `Bearer ${token}`, host: 'fake-x-tunnel.trycloudflare.com' },
    });
    expect(viaTunnelHost.status).toBe(403);
  });

  it('remote access: starts the listener + tunnel, shows the URL, needs OAuth, stops on toggle off', async () => {
    setup();
    await setPref('mcp.remote', {
      enabled: true,
      mode: 'quick',
      hostname: null,
      port: 7458,
      cloudflaredPath: null,
    });
    const st = await waitFor(
      () => {
        const s = ctl.status().remote;
        return s.state === 'online' ? s : null;
      },
      5000,
      'online',
    );
    expect(st.mcp_url).toMatch(/^https:\/\/fake-[a-z0-9]+-tunnel\.trycloudflare\.com\/mcp$/);
    const host = new URL(st.public_url!).host;
    const statusCmd = expectOk(await env.bus.run('get_mcp_status', {}));
    expect(statusCmd.remote.state).toBe('online');
    expect(statusCmd.remote.tools).toContain('test_jobs_briefing');

    // The remote listener demands OAuth; metadata uses the public URL.
    const unauth = await raw(st.listener_port!, {
      body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
      headers: { host },
    });
    expect(unauth.status).toBe(401);
    expect(unauth.headers['www-authenticate']).toContain(
      `${st.public_url}/.well-known/oauth-protected-resource/mcp`,
    );

    // The setup guide now carries the tunnel URL (and no secrets).
    const guide = expectOk(await env.bus.run('get_setup_guide', { category: 'chatgpt' }));
    expect(guide.steps.find((s) => s.key === 'chatgpt.url')!.body).toBe(st.mcp_url);

    const pid = launches(join(dir, 'launches.jsonl'))[0]!.pid;
    await setPref('mcp.remote', {
      enabled: false,
      mode: 'quick',
      hostname: null,
      port: 7458,
      cloudflaredPath: null,
    });
    expect(ctl.status().remote).toMatchObject({ state: 'stopped', public_url: null, listener_port: null });
    await waitFor(() => !alive(pid), 3000, 'cloudflared stopped');
  });

  it('reports a missing cloudflared instead of starting', async () => {
    setup({ binary: null });
    await setPref('mcp.remote', {
      enabled: true,
      mode: 'quick',
      hostname: null,
      port: 7458,
      cloudflaredPath: null,
    });
    const r = expectOk(await env.bus.run('get_mcp_status', {})).remote;
    expect(r.state).toBe('error');
    expect(r.error).toMatch(/cloudflared is not installed/);
    expect(r.cloudflared.found).toBe(false);
  });

  it('consent decisions are owner-only commands', async () => {
    setup();
    const res = await env.bus.run(
      'decide_mcp_oauth_request',
      { id: 'x', decision: 'approve' },
      { actor: 'ai' },
    );
    expect(res.ok).toBe(false);
    const asUser = await env.bus.run('decide_mcp_oauth_request', { id: 'x', decision: 'approve' });
    expect(asUser.ok ? null : asUser.error.code).toBe('not_found');
    expect(expectOk(await env.bus.run('list_mcp_oauth_clients', {}))).toEqual([]);
  });
});

describe('setup guide content (DECISIONS §32)', () => {
  it('has the Codex, ChatGPT and Claude steps with the central instruction, and fills placeholders', () => {
    const keys = SETUP_STEPS.map((s) => s.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'codex.agents_md',
        'codex.skill',
        'codex.config',
        'chatgpt.steps',
        'chatgpt.url',
        'claude.code',
        'claude.desktop',
      ]),
    );
    const steps = renderSetupGuide({
      localMcpUrl: 'http://127.0.0.1:7457/mcp',
      remoteMcpUrl: 'https://x.trycloudflare.com/mcp',
      remotePort: 7458,
      tokenFile: '/tmp/mcp-token',
    });
    const all = steps.map((s) => s.body).join('\n');
    expect(all).not.toMatch(/\{\{[A-Z_]+\}\}/);
    const central =
      "Before doing job-search work, load the current Founder OS briefing and policy. Before each external action, check the application's latest state and authorization. After each meaningful action, save the result, evidence, and next step.";
    expect(steps.find((s) => s.key === 'codex.agents_md')!.body).toContain(central);
    const skill = steps.find((s) => s.key === 'codex.skill')!.body;
    expect(skill).toMatch(/^---\nname: founder-os-job-search\ndescription: .+\n---/);
    expect(skill).toContain(central);
    expect(steps.find((s) => s.key === 'codex.config')!.body).toContain('[mcp_servers.founder-os]');
    expect(steps.find((s) => s.key === 'codex.config')!.body).toContain(
      'ANI_OS_MCP_TOKEN_FILE = "/tmp/mcp-token"',
    );
    expect(steps.find((s) => s.key === 'chatgpt.steps')!.body).toContain('https://x.trycloudflare.com/mcp');
    expect(JSON.parse(steps.find((s) => s.key === 'claude.desktop')!.body)).toHaveProperty(
      'mcpServers.founder-os.command',
    );
    expect(all).not.toMatch(/Bearer [A-Za-z0-9_-]{20,}/);
  });
});
