import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setConnectRuntime } from '@core/importexport/runtimePort';
import { approvalRunCommand, estimateEntities, needsApproval } from '@core/mcp/approvals';
import { SETUP_STEPS } from '@core/mcp/setup/setupGuide';
import { describePolicyRequest, requesterName } from '@core/jobsearch/policyChange';
import { DEFAULT_PERMISSIONS, DEFAULT_PREFERENCES } from '@core/jobsearch/types';
import { fail, newEnv, run, savedApplication, undo, type TestEnv } from './helpers';

let env: TestEnv;
beforeEach(() => {
  env = newEnv();
  setConnectRuntime({ bus: env.bus, db: env.db, sqlite: env.sqlite, events: env.events });
});
afterEach(() => {
  setConnectRuntime(null);
  env.close();
});

describe('Codex skill text (setup guide)', () => {
  const skill = SETUP_STEPS.find((s) => s.key === 'codex.skill')!.body;
  const agents = SETUP_STEPS.find((s) => s.key === 'codex.agents_md')!.body;
  const CENTRAL =
    "Before doing job-search work, load the current Founder OS briefing and policy. Before each external action, check the application's latest state and authorization. After each meaningful action, save the result, evidence, and next step.";

  it('keeps the central instruction verbatim', () => {
    expect(skill).toContain(CENTRAL);
    expect(agents).toContain(CENTRAL);
  });

  it('names only real jobs tools, covering the intended flow in order', () => {
    const named = [...skill.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((m) => m[1]!);
    const tools = new Set(env.bus.list().map((c) => c.name));
    const notTools = new Set(['tailor_draft', 'follow_up', 'search_save', 'pending_approval']);
    for (const n of named) if (!notTools.has(n)) expect(tools.has(n), n).toBe(true);
    const flow = [
      'get_job_briefing',
      'check_job_duplicate',
      'upsert_job_opportunity',
      'create_job_document',
      'prepare_job_submission',
      'claim_job_task',
      'check_action_allowed',
      'start_job_submission',
      'record_submission_result',
      'record_job_handoff',
    ];
    let at = -1;
    for (const f of flow) {
      const i = skill.indexOf(`\`${f}\``);
      expect(i, f).toBeGreaterThan(at);
      at = i;
    }
  });
});

describe('setup steps seed', () => {
  it('seeds the bundled guide, fills placeholders on read, and never overwrites owner edits', async () => {
    const first = await run(env, 'sync_job_setup_steps', {}, 'system');
    expect(first.added).toBe(SETUP_STEPS.length);
    const listed = await run(env, 'list_job_setup_steps', {});
    expect(listed.total).toBe(SETUP_STEPS.length);
    for (const s of listed.steps) expect(s.body).not.toMatch(/\{\{[A-Z_]+\}\}/);

    await run(env, 'set_job_setup_step', { key: 'codex.agents_md', body: 'My own AGENTS.md' });
    await run(env, 'set_job_setup_step', { key: 'codex.config', done: true });
    const again = await run(env, 'sync_job_setup_steps', {}, 'system');
    expect(again).toEqual({ added: 0, updated: 0 });
    const after = await run(env, 'list_job_setup_steps', {});
    const byKey = Object.fromEntries(after.steps.map((s: { key: string }) => [s.key, s]));
    expect(byKey['codex.agents_md'].body).toBe('My own AGENTS.md');
    expect(byKey['codex.agents_md'].source).toBe('user');
    expect(byKey['codex.config'].doneAt).toBeTruthy();
    expect(byKey['codex.config'].source).toBe('seed');
  });
});

describe('MCP bulk heuristic for jobs tools', () => {
  const jobsCmd = {
    name: 'upsert_job_opportunity',
    mutates: true,
    confirm: 'never' as const,
    mcpGroup: 'jobs',
  };
  it('does not count link / evidence / candidate-id arrays of jobs commands', () => {
    const links = [1, 2, 3, 4, 5].map((i) => ({ url: `https://b${i}.example/job` }));
    expect(estimateEntities({ company: 'A', links }, jobsCmd)).toBe(1);
    expect(estimateEntities({ id: 'x', addLinks: links, addEvidence: links }, jobsCmd)).toBe(1);
    expect(estimateEntities({ candidateApplicationIds: ['a', 'b', 'c', 'd'] }, jobsCmd)).toBe(1);
    expect(needsApproval(jobsCmd, { company: 'A', links })).toBe(false);
    // other arrays still count, and other groups are unchanged
    expect(needsApproval(jobsCmd, { ops: [1, 2, 3, 4] })).toBe(true);
    expect(needsApproval({ ...jobsCmd, mcpGroup: undefined }, { links })).toBe(true);
    expect(needsApproval({ name: 'apply_schedule', mutates: true, confirm: 'never' }, {})).toBe(true);
  });

  it('an MCP call with 5 board links runs directly; a permission widening still waits', async () => {
    const mcp = approvalRunCommand(env.bus);
    const links = [1, 2, 3, 4, 5].map((i) => ({ url: `https://board${i}.example/jobs/77`, board: `b${i}` }));
    const res = await mcp(
      'upsert_job_opportunity',
      { company: 'Linkful', role: 'Engineer', links, agentId: 'codex' },
      { batchId: 'b1' } as never,
    );
    expect(res.ok).toBe(true);
    expect((res as { data: { status?: string } }).data.status).toBeUndefined();
    const widen = await mcp(
      'set_job_action_permission',
      { category: 'submit', permission: { enabled: true }, agentId: 'codex' },
      { batchId: 'b2' } as never,
    );
    expect(widen.ok && (widen.data as { status: string }).status).toBe('pending_approval');
  });
});

describe('policy approval wording', () => {
  it('names the agent and the action in plain words', async () => {
    const r = await run(
      env,
      'set_job_action_permission',
      { category: 'submit', permission: { enabled: true, dailyLimit: 5 }, agentId: 'codex' },
      'mcp',
    );
    expect(r.status).toBe('pending_approval');
    const [a] = await run(env, 'list_mcp_approvals', { status: 'pending' });
    expect(a.summary).toBe('Codex wants to allow submitting applications (up to 5 a day)');
    const note = env.platform.calls.find((c) => JSON.stringify(c).includes('job-search permission'));
    expect(JSON.stringify(note)).toContain('Codex wants to allow submitting applications');
  });

  it('describes limit raises, loosened conditions and preference widenings', () => {
    const cur = { preferences: DEFAULT_PREFERENCES, permissions: DEFAULT_PERMISSIONS };
    const on = { ...DEFAULT_PERMISSIONS.submit, enabled: true, dailyLimit: 5 };
    const a = { preferences: DEFAULT_PREFERENCES, permissions: { ...DEFAULT_PERMISSIONS, submit: on } };
    const b = {
      preferences: DEFAULT_PREFERENCES,
      permissions: {
        ...DEFAULT_PERMISSIONS,
        submit: { ...on, dailyLimit: 10, conditions: { ...on.conditions, requireCompensationMet: false } },
      },
    };
    const change = { kind: 'permission' as const, category: 'submit' as const, patch: {} };
    expect(describePolicyRequest(change, a, b, ['x'], { agentId: 'chatgpt', actor: 'mcp' })).toBe(
      'ChatGPT wants to raise the daily limit for submitting applications from 5 to 10; stop requiring compensation meeting your minimum for submitting applications',
    );
    expect(
      describePolicyRequest({ kind: 'preferences', patch: {} }, cur, cur, ['locations: now also UK'], {
        agentId: null,
        actor: 'ai',
      }),
    ).toBe('The in-app assistant wants to widen your job-search preferences: locations: now also UK');
    expect(requesterName(null, 'mcp')).toBe('An MCP client');
    expect(requesterName('my-bot', 'mcp')).toBe('My-bot');
  });
});

describe('⌘Z guard on versions used by a submission', () => {
  async function submitWithProfile() {
    await run(env, 'set_profile_fact', {
      employment: { id: 'acme', employer: 'Acme', title: 'Engineer', startDate: '2022-01' },
    });
    const { applicationId } = await savedApplication(env);
    const resume = await run(env, 'create_job_document', {
      kind: 'resume',
      title: 'R',
      markdown: '# Alex',
      applicationId,
    });
    const sub = await run(env, 'prepare_job_submission', {
      applicationId,
      materials: { resumeDocumentId: resume.id },
    });
    return { applicationId, sub };
  }

  it('refuses to undo a profile version that a submission was made from', async () => {
    const before = await submitWithProfile();
    expect(before.sub.profileVersion).toBe(1);
    const profileBatch = (
      env.sqlite
        .prepare(
          "select batch_id from change_log where entity = 'job_profile_versions' and before is null order by id desc limit 1",
        )
        .get() as { batch_id: string }
    ).batch_id;
    const err = await fail(env, 'undo', { batchId: profileBatch });
    expect(err.code).toBe('conflict');
    expect(err.message).toMatch(/profile version 1 is part of the application to Acme/);
    // once the submission is gone (its own batch undone), the profile change can be undone again
    await undo(env); // prepare_job_submission
    const ok = await run(env, 'undo', { batchId: profileBatch });
    expect(ok.command).toBe('set_profile_fact');
  });

  it('refuses to undo a policy version that was in force when an application was submitted', async () => {
    await run(env, 'set_job_action_permission', { category: 'submit', permission: { enabled: true } });
    const policyBatch = (
      env.sqlite
        .prepare(
          "select batch_id from change_log where entity = 'job_policy_versions' order by id desc limit 1",
        )
        .get() as { batch_id: string }
    ).batch_id;
    const { sub } = await submitWithProfile();
    // still only prepared: undoing the policy is fine in principle (nothing sent yet)
    await run(env, 'start_job_submission', { submissionId: sub.id });
    const err = await fail(env, 'undo', { batchId: policyBatch });
    expect(err.code).toBe('conflict');
    expect(err.message).toMatch(/policy version 1 was in force when the application to Acme/);
  });

  it('still undoes versions nobody used', async () => {
    await run(env, 'set_job_search_preferences', { preferences: { locations: ['India'] } });
    const u = await undo(env);
    expect(u.command).toBe('set_job_search_preferences');
  });
});
