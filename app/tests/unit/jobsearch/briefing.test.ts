import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { discoverCommands } from '@core/bus/registry';
import { buildToolTable } from '@core/mcp/tools';
import { estimateEntities } from '@core/mcp/approvals';
import { AI_HIDDEN } from '@core/chat/exposure';
import { fail, newEnv, run, savedApplication, type TestEnv } from './helpers';

let env: TestEnv;
beforeEach(() => (env = newEnv()));
afterEach(() => env.close());

describe('get_job_briefing ("Continue my job search")', () => {
  it('an empty workspace gives the rules, defaults and nothing pending', async () => {
    const b = await run(env, 'get_job_briefing', {}, 'mcp');
    expect(b.operatingRules.length).toBeGreaterThan(5);
    expect(b).toMatchObject({
      profile: { version: 0, openQuestions: 0 },
      policy: { version: 0 },
      pipeline: { total: 0 },
      pendingWork: [],
      needsYou: [],
      claims: [],
      interrupted: [],
      setup: { done: 0, total: 0 },
    });
    expect(b.since).toBe(new Date(env.clock.now.getTime() - 86_400_000).toISOString());
    expect((await fail(env, 'get_job_briefing', { since: 'yesterday' })).field).toBe('since');
  });

  it('the first complete loop resumes correctly in a fresh session', async () => {
    // owner sets boundaries
    await run(env, 'set_profile_fact', {
      employment: { employer: 'Side project', title: 'Founder', startDate: '2023-04' },
    });
    await run(env, 'set_job_action_permission', {
      category: 'submit',
      permission: { enabled: true, dailyLimit: 5 },
    });
    await run(env, 'set_job_search_preferences', {
      preferences: { roleFamilies: ['backend'], compensation: { minimum: 2_000_000, currency: 'INR' } },
    });
    // Codex session 1: find, save, prepare, submit, record
    const { applicationId } = await savedApplication(
      env,
      { jobDescription: 'Backend role, remote from India' },
      'mcp',
    );
    const cv = await run(
      env,
      'create_job_document',
      { kind: 'resume', title: 'CV Acme', markdown: '# Alex', applicationId, agentId: 'codex' },
      'mcp',
    );
    const sub = await run(
      env,
      'prepare_job_submission',
      {
        applicationId,
        materials: { resumeDocumentId: cv.id, answers: [{ question: 'Notice?', answer: '30 days' }] },
        agentId: 'codex',
      },
      'mcp',
    );
    await run(env, 'claim_job_task', { resource: `submission:${applicationId}`, agentId: 'codex' }, 'mcp');
    expect(
      (await run(env, 'check_action_allowed', { category: 'submit', applicationId, agentId: 'codex' }, 'mcp'))
        .allowed,
    ).toBe(true);
    await run(env, 'start_job_submission', { submissionId: sub.id, agentId: 'codex' }, 'mcp');
    await run(
      env,
      'record_submission_result',
      { submissionId: sub.id, outcome: 'confirmed', confirmation: 'Ref 991', agentId: 'codex' },
      'mcp',
    );
    await run(
      env,
      'record_job_handoff',
      { summary: 'Applied to Acme', resumePoint: 'Look for 2 more backend roles', agentId: 'codex' },
      'mcp',
    );
    // ChatGPT next day: imports the recruiter reply
    env.clock.now = new Date('2026-12-15T05:00:00Z');
    await run(
      env,
      'import_job_message',
      {
        sourceSystem: 'gmail',
        messageId: 'r1',
        threadId: 'th1',
        sentAt: '2026-12-15T04:30:00Z',
        from: 'hr@acme.com',
        summary: 'Asks for availability this week',
        details: { questions: ['When are you free?'] },
        applicationId,
        agentId: 'chatgpt',
      },
      'mcp',
    );
    await run(
      env,
      'ask_profile_question',
      { question: 'Expected CTC?', applicationId, agentId: 'chatgpt' },
      'mcp',
    );
    // a fresh Codex session
    const b = await run(env, 'get_job_briefing', { since: '2026-12-14T00:00:00Z', agentId: 'codex' }, 'mcp');
    expect(b.profile).toMatchObject({ version: 1, openQuestions: 1 });
    expect(b.policy.version).toBe(2);
    expect(b.policy.usageToday.submit).toEqual({ used: 0, limit: 5, enabled: true });
    expect(b.pipeline).toEqual({ total: 1, byStage: { applied: 1 } });
    expect(b.pendingWork[0]).toMatchObject({ applicationId, nextAction: 'Reply: When are you free?' });
    expect(b.repliesDue).toHaveLength(1);
    expect(b.needsYou.map((n: { title: string }) => n.title)).toEqual(['Expected CTC?']);
    expect(b.interrupted).toEqual([
      expect.objectContaining({ kind: 'handoff', resumePoint: 'Look for 2 more backend roles' }),
    ]);
    expect(b.recentUpdates.activity.map((a: { action: string }) => a.action)).toEqual(
      expect.arrayContaining([
        'submission_prepared',
        'submission_started',
        'submission_result',
        'message_imported',
      ]),
    );
    expect(b.claims).toHaveLength(0);
    // "What did we send to this company?"
    const full = await run(env, 'get_job_application', { id: applicationId }, 'mcp');
    expect(full.submissions[0]).toMatchObject({
      status: 'confirmed',
      profileVersion: 1,
      resumeDocumentId: cv.id,
      confirmation: 'Ref 991',
    });
    expect(full.snapshots[0].content).toBe('Backend role, remote from India');
    expect(full.submissions[0].jdSnapshotId).toBe(full.snapshots[0].id);
  });
});

describe('MCP exposure of the jobs commands', () => {
  const commands = discoverCommands();
  const jobs = commands.filter((c) => c.mcpGroup === 'jobs');
  const INTERNAL = ['apply_job_policy_change', 'set_job_document_rendered', 'sync_job_setup_steps'];
  /** renderer-only reads (file bytes for the in-app viewer) */
  const UI_ONLY = ['get_job_document_file'];

  it('every job-search command is in MCP group "jobs" (internal ones excepted)', () => {
    const files = import.meta.glob('../../../src/core/commands/jobsearch/*.cmd.ts');
    const names = Object.keys(files).map((p) => p.split('/').pop()!.replace('.cmd.ts', ''));
    expect(names.length).toBeGreaterThan(60);
    for (const n of names) {
      const c = commands.find((x) => x.name === n)!;
      if (INTERNAL.includes(n) || UI_ONLY.includes(n)) expect(c.mcpGroup, n).toBeUndefined();
      else expect(c.mcpGroup, n).toBe('jobs');
    }
    for (const n of INTERNAL) expect(AI_HIDDEN[n]).toBe('internal');
  });

  it('every jobs tool has a valid object input schema for MCP', () => {
    const table = buildToolTable(jobs.map((c) => ({ ...c, exposeToMcp: true })));
    expect(table.size).toBe(jobs.length);
    for (const [, e] of table) expect(e.tool.inputSchema.type).toBe('object');
  });

  it('single-record calls never look like bulk changes (no >3-item top-level arrays in normal use)', () => {
    expect(estimateEntities({ preferences: { roleFamilies: ['a', 'b', 'c', 'd', 'e'] } })).toBe(1);
    expect(estimateEntities({ applicationId: 'x', materials: { answers: [1, 2, 3, 4, 5] } })).toBe(1);
    expect(estimateEntities({ messageId: 'm', details: { to: [1, 2, 3, 4], questions: [1, 2, 3, 4] } })).toBe(
      1,
    );
  });
});
