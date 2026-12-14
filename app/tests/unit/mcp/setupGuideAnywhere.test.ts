/** DECISIONS §36 setup steps: Codex anywhere (token + OAuth), Codex cloud, stable os.example.com URL. */
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AnyCommand } from '@core/bus/types';
import { approvalRunCommand } from '@core/mcp/approvals';
import { groupMembers, toolsForGroups } from '@core/mcp/groups';
import { AccessTokenService } from '@core/mcp/remote/accessTokens';
import { OAuthService, scopesToGroups } from '@core/mcp/remote/oauth';
import { startRemoteMcpServer } from '@core/mcp/remote/server';
import { renderSetupGuide, SETUP_STEPS } from '@core/mcp/setup/setupGuide';
import { createTestEnv, expectOk, type TestEnv } from '../../helpers/db';

vi.setConfig({ testTimeout: 20_000 });

const base = { localMcpUrl: 'http://127.0.0.1:7457/mcp', remotePort: 7458, tokenFile: '/tmp/mcp-token' };
const step = (steps: ReturnType<typeof renderSetupGuide>, key: string) =>
  steps.find((s) => s.key === key)!.body;
const OFFLINE = /unreachable[\s\S]*Mac is off[\s\S]*never guess or invent Founder OS state/;

let env: TestEnv | null = null;
afterEach(() => {
  env?.close();
  env = null;
});

describe('setup guide: Codex anywhere', () => {
  it('has steps for this Mac, other computers, OAuth, Codex cloud, ChatGPT and Claude remote', () => {
    const keys = SETUP_STEPS.map((s) => s.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'codex.steps',
        'codex.config',
        'codex.remote_steps',
        'codex.remote_config',
        'codex.remote_oauth',
        'codex.cloud_steps',
        'codex.cloud_setup_script',
        'chatgpt.steps',
        'chatgpt.url',
        'claude.remote',
        'claude.desktop_steps',
      ]),
    );
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of ['codex.remote_config', 'codex.cloud_setup_script', 'claude.remote'])
      expect(SETUP_STEPS.find((s) => s.key === k)!.copy).toBe(true);
  });

  it('renders every placeholder with the stable os.example.com URL and the token env var (never a token)', () => {
    const steps = renderSetupGuide({ ...base, remoteMcpUrl: null });
    const all = steps.map((s) => s.body).join('\n');
    expect(all).not.toMatch(/\{\{[A-Z_]+\}\}/);
    expect(all).not.toMatch(/fos_[A-Za-z0-9_-]{20,}/);
    expect(all).not.toMatch(/Bearer [A-Za-z0-9_-]{20,}/);
    const cfg = step(steps, 'codex.remote_config');
    expect(cfg).toContain('[mcp_servers.founder-os]');
    expect(cfg).toContain('url = "https://os.example.com/mcp"');
    expect(cfg).toContain('bearer_token_env_var = "FOUNDER_OS_TOKEN"');
    expect(step(steps, 'codex.remote_steps')).toContain('export FOUNDER_OS_TOKEN=');
    expect(step(steps, 'codex.remote_oauth')).toContain(
      'codex mcp add founder-os --url https://os.example.com/mcp',
    );
    expect(step(steps, 'codex.remote_oauth')).toContain('codex mcp login founder-os');
    const cloud = step(steps, 'codex.cloud_steps');
    expect(cloud).toContain('os.example.com');
    expect(cloud).toMatch(/Environment variables/);
    expect(cloud).toMatch(/secrets before the agent phase/);
    expect(cloud).toMatch(/POST/);
    expect(step(steps, 'claude.remote')).toContain('Authorization: Bearer ${FOUNDER_OS_TOKEN}');
    expect(step(steps, 'claude.desktop_steps')).toContain('https://os.example.com/mcp');
    // The local stdio config is unchanged.
    expect(step(steps, 'codex.config')).toContain('ANI_OS_MCP_TOKEN_FILE = "/tmp/mcp-token"');
    // A custom hostname flows through.
    const custom = renderSetupGuide({
      ...base,
      remoteMcpUrl: null,
      stableMcpUrl: 'https://mcp.example.com/mcp',
    });
    expect(step(custom, 'codex.remote_config')).toContain('url = "https://mcp.example.com/mcp"');
    expect(step(custom, 'codex.cloud_steps')).toContain('`mcp.example.com`');
  });

  it('AGENTS.md snippet and skill keep the central rule and add the offline rule + connection check', () => {
    const steps = renderSetupGuide({ ...base, remoteMcpUrl: null });
    const agents = step(steps, 'codex.agents_md');
    const skill = step(steps, 'codex.skill');
    expect(agents).toContain('## Job search (Founder OS)');
    expect(skill).toMatch(/^---\nname: founder-os-job-search\ndescription: .+\n---/);
    for (const body of [agents, skill]) {
      expect(body).toMatch(OFFLINE);
      expect(body).toContain('get_server_info');
      expect(body).toContain('load the current Founder OS briefing and policy');
    }
  });

  it('get_setup_guide uses the stable URL; the ChatGPT URL is the stable one in named mode', async () => {
    env = createTestEnv();
    let guide = expectOk(await env.bus.run('get_setup_guide', { category: 'codex' }));
    expect(guide.steps.find((s) => s.key === 'codex.remote_config')!.body).toContain(
      'https://os.example.com/mcp',
    );
    expectOk(
      await env.bus.run('set_preference', {
        key: 'mcp.remote',
        value: {
          enabled: false,
          mode: 'named',
          hostname: 'os.example.com',
          port: 7458,
          cloudflaredPath: null,
        },
      }),
    );
    guide = expectOk(await env.bus.run('get_setup_guide', { category: 'chatgpt' }));
    expect(guide.steps.find((s) => s.key === 'chatgpt.url')!.body).toBe('https://os.example.com/mcp');
  });

  it('the Codex cloud setup script writes config.toml and its fos helper calls tools with the token', async () => {
    env = createTestEnv();
    const e = env;
    let publicUrl = '';
    const tokens = new AccessTokenService({
      db: e.db,
      getKey: () => Buffer.alloc(32, 3),
      allowedScopes: () => ['tools:core', 'tools:jobs'],
    });
    const commands = e.bus.list().map((c) => e.bus.get(c.name)! as AnyCommand & { mcpGroup?: unknown });
    const members = groupMembers(commands);
    const exposed = new Set(Object.values(members).flat());
    const server = await startRemoteMcpServer({
      port: 0,
      publicUrl: () => publicUrl,
      oauth: new OAuthService({ db: e.db, getKey: () => Buffer.alloc(32, 3), allowedScopes: () => [] }),
      commands: commands.map((c) => ({ ...c, exposeToMcp: exposed.has(c.name) })),
      runCommand: approvalRunCommand(e.bus),
      extraBearer: tokens.bearerVerifier,
      toolsForScopes: (s) => toolsForGroups(members, scopesToGroups(s)),
    });
    publicUrl = `http://127.0.0.1:${server.port}`;
    const home = mkdtempSync(join(tmpdir(), 'fos-cloud-'));
    try {
      const script = step(
        renderSetupGuide({ ...base, remoteMcpUrl: null, stableMcpUrl: `${publicUrl}/mcp` }),
        'codex.cloud_setup_script',
      );
      const { token } = tokens.create({ name: 'Codex cloud', groups: ['core'] });
      const runEnv = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, FOUNDER_OS_TOKEN: token };
      execFileSync('bash', ['-c', script], { env: runEnv });
      execFileSync('bash', ['-c', script], { env: runEnv }); // idempotent: config written once
      const toml = readFileSync(join(home, '.codex/config.toml'), 'utf8');
      expect(toml.match(/\[mcp_servers\.founder-os\]/g)).toHaveLength(1);
      expect(toml).toContain('bearer_token_env_var = "FOUNDER_OS_TOKEN"');
      // async: the listener runs in this process, so the event loop must stay free
      const run = promisify(execFile);
      const out = (await run(join(home, '.local/bin/fos'), ['get_server_info', '{}'], { env: runEnv }))
        .stdout;
      const res = JSON.parse(out) as { result: { structuredContent: { data: { server: string } } } };
      expect(res.result.structuredContent.data.server).toBe('founder-os');
      // A wrong token fails (HTTP 401 → non-zero exit); no token at all refuses to run.
      await expect(
        run(join(home, '.local/bin/fos'), ['get_server_info'], {
          env: { ...runEnv, FOUNDER_OS_TOKEN: `fos_${'x'.repeat(43)}` },
        }),
      ).rejects.toThrow();
      await expect(
        run(join(home, '.local/bin/fos'), ['get_server_info'], { env: { PATH: runEnv.PATH, HOME: home } }),
      ).rejects.toThrow();
    } finally {
      rmSync(home, { recursive: true, force: true });
      await server.stop();
    }
  });
});
