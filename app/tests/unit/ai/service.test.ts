/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import {
  AutoCapReachedError,
  NeedsKeyError,
  createAiProvider,
  createAiService,
  createContextBuilder,
  resolveModel,
  type AiSettings,
  type UsageRecord,
} from '@core/ai/index.js';
import { COMMANDS, fakeRunCommand } from './helpers/commands.js';
import { aText, aToolUse, anthropicMsg, mockFetch, oCall, oText, openaiResp } from './helpers/mockFetch.js';

const buildContext = createContextBuilder({
  now: () => new Date('2026-12-14T04:35:00Z'),
  timezone: () => 'Asia/Kolkata',
  getProjects: () => [
    { id: 'p1', name: 'Career', area: 'career' },
    { id: 'p2', name: 'Client work', area: 'business' },
  ],
  getPreferences: () => [],
  getActiveGoals: () => [],
  getTodayPlan: () => [],
  getCurrentSession: () => null,
});

function service(settings: AiSettings, autoUsed = 0) {
  const m = mockFetch();
  const logged: UsageRecord[] = [];
  const f = fakeRunCommand();
  let n = 0;
  const svc = createAiService({
    getSettings: () => settings,
    deps: { fetch: m.fetch, maxRetries: 0, logUsage: (r) => void logged.push(r) },
    countAutoRequestsToday: () => autoUsed,
    buildContext,
    commands: () => COMMANDS,
    runCommand: f.run,
    newId: () => `id${++n}`,
  });
  return { svc, m, logged, calls: f.calls };
}

describe('factory', () => {
  it('picks the provider from ai.provider with per-provider default models', () => {
    expect(createAiProvider({ provider: 'anthropic', keys: { anthropic: 'a' } })).toMatchObject({
      name: 'anthropic',
      model: 'claude-sonnet-5-5',
    });
    expect(createAiProvider({ provider: 'openai', keys: { openai: 'o' } })).toMatchObject({
      name: 'openai',
      model: 'gpt-6.2-sol',
    });
    expect(
      createAiProvider({ provider: 'openai', keys: { openai: 'o' }, models: { openai: 'gpt-6-luna' } }).model,
    ).toBe('gpt-6-luna');
    expect(resolveModel({ provider: 'anthropic', keys: {}, models: { anthropic: '  ' } })).toBe(
      'claude-sonnet-5-5',
    );
  });
  it('missing key for the chosen provider → NeedsKeyError', () => {
    expect(() => createAiProvider({ provider: 'anthropic', keys: { openai: 'o' } })).toThrow(NeedsKeyError);
    expect(() => createAiProvider({ provider: 'openai', keys: { anthropic: 'a' } })).toThrow(NeedsKeyError);
  });
});

describe('AiService', () => {
  it('auto requests are blocked at the daily cap before any HTTP call; manual still runs', async () => {
    const { svc, m } = service({ provider: 'anthropic', keys: { anthropic: 'a' }, dailyAutoCap: 5 }, 5);
    await expect(svc.extractInbox({ text: 'call Riya' }, 'auto')).rejects.toBeInstanceOf(AutoCapReachedError);
    expect(m.requests).toHaveLength(0);
    m.push(anthropicMsg([aText(JSON.stringify({ tasks: [], goals: [], events: [], updates: [] }))]));
    const res = await svc.extractInbox({ text: 'call Riya' }, 'manual');
    expect(res.value.tasks).toEqual([]);
  });

  it('extractInbox (OpenAI) sends context + project enum and tags usage as auto', async () => {
    const { svc, m, logged } = service({ provider: 'openai', keys: { openai: 'o' } });
    m.push(
      openaiResp([
        oText(
          JSON.stringify({
            tasks: [
              {
                title: 'Call Riya',
                next_action: null,
                done_when: null,
                project: 'Career',
                goal: null,
                estimate_min: null,
                priority: null,
                due_at: null,
                evidence: 'call Riya',
              },
            ],
            goals: [],
            events: [],
            updates: [],
          }),
        ),
      ]),
    );
    const res = await svc.extractInbox({ text: 'call Riya about the role' }, 'auto');
    expect(res.value.tasks[0]!.project).toBe('Career');
    const body = m.requests[0]!.body;
    expect(body.text.format.name).toBe('inbox_extraction');
    expect(JSON.stringify(body.text.format.schema)).toContain('Client work');
    expect(body.input[0].content[0]).toMatchObject({ type: 'input_text' });
    expect(body.input[0].content[0].text).toContain('<context>');
    expect(logged[0]).toMatchObject({ purpose: 'inbox_extraction', mode: 'auto', request_id: 'id1' });
  });

  it('planDay: propose_schedule runs (read-only), result returned for ghost-block preview', async () => {
    const { svc, m, calls } = service({ provider: 'anthropic', keys: { anthropic: 'a' } });
    m.push(
      anthropicMsg([
        aToolUse('t1', 'propose_schedule', {
          date: '2026-12-14',
          blocks: [{ title: 'Interview prep', start_at: 'a', end_at: 'b' }],
        }),
      ]),
      anthropicMsg([aText('Moved Client work after the interview.')]),
    );
    const res = await svc.planDay('Move Client work after my interview, give me 45 min prep');
    expect(calls.map((c) => c.name)).toEqual(['propose_schedule']);
    expect(res.toolCalls[0]!.outcome.data).toMatchObject({ diff: { added: 2 } });
    const tools = m.requests[0]!.body.tools.map((t: any) => t.name);
    expect(tools).toEqual(['get_day_plan', 'list_tasks', 'propose_schedule']); // get_goal_report not registered in fixture
    expect(m.requests[0]!.body.messages[0].content).toContain('give me 45 min prep');
    expect(res.batchId).toBeTruthy();
  });

  it('chat: apply_schedule from the AI is gated; approve applies in the turn batch', async () => {
    const { svc, m, calls } = service({ provider: 'openai', keys: { openai: 'o' } });
    m.push(
      openaiResp([
        oCall('c1', 'apply_schedule', {
          date: '2026-12-14',
          blocks: [{ title: 'x', start_at: 'a', end_at: 'b', kind: null, task_id: null }],
        }),
      ]),
      openaiResp([oText('I prepared the change; press Apply to confirm.')]),
    );
    const res = await svc.chat([], 'apply that plan');
    expect(calls).toHaveLength(0);
    expect(res.pendingConfirmations).toHaveLength(1);
    const applied = await res.executor.approve(res.pendingConfirmations[0]!.confirmation_id);
    expect(applied.ok).toBe(true);
    expect(calls[0]).toMatchObject({ name: 'apply_schedule', ctx: { actor: 'ai', batchId: res.batchId } });
    // strict nulls for optional block fields were stripped
    expect((calls[0]!.input as any).blocks[0]).toEqual({ title: 'x', start_at: 'a', end_at: 'b' });
  });

  it('narrateReview validates evidence ids and repairs once', async () => {
    const { svc, m } = service({ provider: 'anthropic', keys: { anthropic: 'a' } });
    const bad = {
      summary: [{ text: 'A productive week.', evidence_ids: ['zzz'] }],
      suggestion: { text: 'Protect mornings.', evidence_ids: ['m:pm'], action: null },
    };
    const good = {
      summary: [{ text: 'Plan match was 72%.', evidence_ids: ['m:pm'] }],
      suggestion: { text: 'Protect mornings.', evidence_ids: ['m:pm'], action: null },
    };
    m.push(anthropicMsg([aText(JSON.stringify(bad))]), anthropicMsg([aText(JSON.stringify(good))]));
    const res = await svc.narrateReview(
      {
        period: 'week',
        start: 's',
        end: 'e',
        metrics: { plan_match: '72%' },
        evidence: [{ id: 'm:pm', fact: 'plan match 72%' }],
      },
      { mode: 'manual' },
    );
    expect(res.repaired).toBe(true);
    expect(res.value.summary[0]!.text).toBe('Plan match was 72%.');
    const repairMsg = m.requests[1]!.body.messages[2].content as string;
    expect(repairMsg).toContain('unknown evidence id');
    expect(repairMsg).toContain('plan match');
  });

  it('transcribe needs an OpenAI key even when provider = anthropic', async () => {
    const { svc } = service({ provider: 'anthropic', keys: { anthropic: 'a' } });
    await expect(
      svc.transcribe({ source: new Uint8Array([1]), mime: 'audio/webm' }, 'manual'),
    ).rejects.toBeInstanceOf(NeedsKeyError);
  });
});
