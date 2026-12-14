import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AutoCapReachedError } from '@core/ai/errors';
import { activityIntervals, aiUsage, changeLog, checkins, planBlocks, tasks } from '@core/db/schema';
import { newId } from '@core/db/ids';
import { expectOk } from '../../helpers/db';
import { aText, aToolUse, anthropicMsg, mockFetch, type MockFetch } from '../ai/helpers/mockFetch';
import { fakeAi, inboxEnv, realAi, type InboxEnv } from './helpers';

let env: InboxEnv;
let m: MockFetch;
beforeEach(() => {
  env = inboxEnv();
  m = mockFetch();
});
afterEach(() => env.cleanup());

const withKeys = () => {
  env.platform.secrets.set('anthropic.api_key', 'test-anthropic');
  realAi(env, m.fetch);
};

describe('ai_chat', () => {
  it('runs tool calls through the bus as actor ai in one undoable batch', async () => {
    withKeys();
    m.push(
      anthropicMsg([aToolUse('t1', 'create_task', { title: 'Email Priya' })]),
      anthropicMsg([aText('Done.')]),
    );
    const out = expectOk(await env.bus.run('ai_chat', { text: 'add a task to email Priya' }));
    expect(out.text).toBe('Done.');
    expect(out.toolResults).toEqual([
      expect.objectContaining({
        name: 'create_task',
        label: 'Create task: Email Priya',
        ok: true,
        mutating: true,
      }),
    ]);
    expect(out.undoToken).toBe(out.batchId);
    const log = env.db.select().from(changeLog).where(eq(changeLog.batchId, out.batchId)).all();
    expect(log.length).toBeGreaterThan(0);
    expect(new Set(log.map((r) => r.actor))).toEqual(new Set(['ai']));
    expectOk(await env.bus.run('undo', { batchId: out.undoToken! }));
    expect(
      env.db
        .select()
        .from(tasks)
        .all()
        .filter((t) => !t.deletedAt),
    ).toHaveLength(0);
  });

  it('the request carries only the compact context and registered tools (no SQL / shell tools)', async () => {
    withKeys();
    m.push(anthropicMsg([aText('Hi')]));
    expectOk(await env.bus.run('ai_chat', { text: 'hello' }));
    const body = m.requests[0]!.body;
    const names: string[] = body.tools.map((t: { name: string }) => t.name);
    expect(names).toContain('create_task');
    expect(names).not.toContain('set_secret');
    expect(names).not.toContain('ai_chat');
    expect(names).not.toContain('capture_audio');
    // whole name parts only: "profile" (job-search profile tools) is not a file tool
    expect(names.some((n) => /(^|_)(sql|shell|files?)(_|$)/i.test(n))).toBe(false);
    const user = JSON.stringify(body.messages[0]);
    expect(user).toContain('<context>');
    expect(user).toContain('Client work');
  });

  it('gated calls come back as previews; Discard writes nothing, Apply runs as ai in the turn batch', async () => {
    withKeys();
    const blocks = [
      { title: 'Prep', startAt: '2026-12-14T04:00:00.000Z', endAt: '2026-12-14T05:00:00.000Z' },
    ];
    m.push(
      anthropicMsg([aToolUse('t1', 'test_apply_bulk', { blocks })]),
      anthropicMsg([aText('Preview ready.')]),
    );
    const out = expectOk(await env.bus.run('ai_chat', { text: 'plan it' }));
    expect(out.pending).toHaveLength(1);
    expect(out.pending[0]).toMatchObject({ command: 'test_apply_bulk', entityCount: 1 });
    expect(out.undoToken).toBeNull();
    const before = env.db.select().from(changeLog).all().length;
    expectOk(
      await env.bus.run('ai_resolve_confirmation', {
        confirmationId: out.pending[0]!.confirmationId,
        approve: false,
      }),
    );
    expect(env.db.select().from(changeLog).all()).toHaveLength(before);
    const gone = await env.bus.run('ai_resolve_confirmation', {
      confirmationId: out.pending[0]!.confirmationId,
      approve: true,
    });
    expect(gone.ok ? null : gone.error.code).toBe('not_found');

    m.push(
      anthropicMsg([aToolUse('t2', 'test_apply_bulk', { blocks })]),
      anthropicMsg([aText('Preview ready.')]),
    );
    const out2 = expectOk(await env.bus.run('ai_chat', { text: 'plan it' }));
    const applied = expectOk(
      await env.bus.run('ai_resolve_confirmation', {
        confirmationId: out2.pending[0]!.confirmationId,
        approve: true,
      }),
    );
    expect(applied).toMatchObject({ status: 'applied', undoToken: out2.batchId });
    const log = env.db.select().from(changeLog).where(eq(changeLog.batchId, out2.batchId)).all();
    expect(log.map((r) => r.actor)).toEqual(['ai']);
    expect(env.db.select().from(planBlocks).all()).toHaveLength(1);
  });

  it('missing key → needs_key error with a clear message', async () => {
    realAi(env, m.fetch);
    const res = await env.bus.run('ai_chat', { text: 'hi' });
    expect(res.ok ? null : res.error).toMatchObject({
      code: 'needs_key',
      message: expect.stringMatching(/Anthropic/),
    });
    expect(m.requests).toHaveLength(0);
  });

  it('switching ai.provider routes the next call to OpenAI without a restart', async () => {
    withKeys();
    env.platform.secrets.set('openai.api_key', 'test-openai');
    expectOk(await env.bus.run('set_preference', { key: 'ai.provider', value: 'openai' }));
    m.push({
      json: {
        id: 'resp_1',
        object: 'response',
        created_at: 1,
        model: 'gpt-6.2-sol',
        status: 'completed',
        output: [
          {
            type: 'message',
            id: 'm1',
            role: 'assistant',
            status: 'completed',
            content: [{ type: 'output_text', text: 'Hello', annotations: [] }],
          },
        ],
        usage: {
          input_tokens: 10,
          output_tokens: 2,
          input_tokens_details: { cached_tokens: 0 },
          output_tokens_details: { reasoning_tokens: 0 },
          total_tokens: 12,
        },
      },
    });
    const out = expectOk(await env.bus.run('ai_chat', { text: 'hi' }));
    expect(out.text).toBe('Hello');
    expect(m.requests[0]!.url).toContain('api.openai.com');
    expect(env.db.select().from(aiUsage).get()).toMatchObject({
      provider: 'openai',
      purpose: 'chat',
      mode: 'manual',
    });
  });

  it('resolves [id] mentions into record links', async () => {
    withKeys();
    const task = expectOk(await env.bus.runRaw('create_task', { title: 'Mock interview' })) as { id: string };
    m.push(anthropicMsg([aText(`You spent 90 min on [${task.id}].`)]));
    const out = expectOk(await env.bus.run('ai_chat', { text: 'how long?' }));
    expect(out.refs).toEqual([{ id: task.id, label: 'Mock interview', type: 'task' }]);
  });
});

describe('plan_my_day', () => {
  it('calls propose_schedule by name, writes nothing and returns + broadcasts the proposal', async () => {
    withKeys();
    const input = {
      date: '2026-12-14',
      upserts: [
        {
          title: 'Interview prep',
          startAt: '2026-12-14T03:45:00.000Z',
          endAt: '2026-12-14T04:30:00.000Z',
          kind: 'flexible',
        },
      ],
    };
    m.push(anthropicMsg([aToolUse('t1', 'propose_schedule', input)]), anthropicMsg([aText('Prep first.')]));
    const before = env.db.select().from(changeLog).all().length;
    const out = expectOk(await env.bus.run('plan_my_day', { instruction: 'Give me 45 min prep' }));
    expect(out.proposal).toMatchObject({ proposalId: expect.any(String) });
    expect(out.proposalInput).toMatchObject(input);
    // the real plan-domain propose_schedule saw the AI's upsert
    expect(out.proposal).toMatchObject({ changeCount: 1 });
    expect(env.db.select().from(changeLog).all()).toHaveLength(before);
    expect(env.emitted.find((e) => e.event === 'ai:schedule-proposal')?.payload).toMatchObject({
      proposal: out.proposal,
    });
    expect(JSON.stringify(m.requests[0]!.body.messages)).toContain('Give me 45 min prep');
  });

  it('returns proposal null when the model did not propose', async () => {
    withKeys();
    m.push(
      anthropicMsg([aText('Your day is already planned.')]),
      anthropicMsg([aText('Your day is already planned.')]),
    );
    const out = expectOk(await env.bus.run('plan_my_day', {}));
    expect(out.proposal).toBeNull();
  });
});

describe('interpret_checkin / confirm_checkin_interpretation', () => {
  const period = { periodStart: '2026-12-14T08:00:00.000Z', periodEnd: '2026-12-14T12:00:00.000Z' };
  const value = {
    intervals: [
      {
        start: '2026-12-14T08:00:00.000Z',
        end: '2026-12-14T09:00:00.000Z',
        project: 'Client work',
        task: null,
        label: 'Demo class',
        is_work: true,
      },
      {
        start: '2026-12-14T09:00:00.000Z',
        end: '2026-12-14T09:30:00.000Z',
        project: null,
        task: null,
        label: 'Lunch',
        is_work: false,
      },
    ],
    reason: 'A parent called.',
    next_intent: 'DDIA',
  };

  it('proposes intervals without writing; confirming records them via record_checkin as actor ai', async () => {
    withKeys();
    m.push(anthropicMsg([aText(JSON.stringify(value))]));
    const before = env.db.select().from(changeLog).all().length;
    const out = expectOk(
      await env.bus.run('interpret_checkin', { ...period, answer: 'demo class, then lunch' }),
    );
    expect(env.db.select().from(changeLog).all()).toHaveLength(before);
    const cm = expectOk(await env.bus.run('list_projects', {})).find((p) => p.name === 'Client work')!;
    expect(out.intervals).toEqual([
      expect.objectContaining({
        startAt: '2026-12-14T08:00:00.000Z',
        projectId: cm.id,
        label: 'Demo class',
        isWork: true,
      }),
      expect.objectContaining({ projectId: null, label: 'Lunch', isWork: false }),
    ]);
    expect(out).toMatchObject({ reason: 'A parent called.', nextIntent: 'DDIA', transcribed: false });

    const saved = expectOk(
      await env.bus.run('confirm_checkin_interpretation', {
        proposalId: out.proposalId,
        intervals: out.intervals.map(({ projectName: _p, ...iv }) => iv),
        nextIntent: out.nextIntent,
      }),
    );
    expect(saved.undoToken).toBeTruthy();
    const log = env.db.select().from(changeLog).where(eq(changeLog.batchId, saved.undoToken!)).all();
    expect(log.length).toBeGreaterThan(0);
    expect(log.every((r) => r.actor === 'ai' && r.command === 'record_checkin')).toBe(true);
    // the tracking domain's record_checkin stored the answer and the intervals
    const answered = env.db
      .select()
      .from(checkins)
      .all()
      .filter((c) => !c.deletedAt);
    expect(answered).toEqual([
      expect.objectContaining({ responseKind: 'correct', rawText: 'demo class, then lunch', ...period }),
    ]);
    const ivs = env.db
      .select()
      .from(activityIntervals)
      .all()
      .filter((i) => !i.deletedAt)
      .sort((a, b) => a.startAt.localeCompare(b.startAt));
    expect(ivs.map((i) => [i.startAt, i.endAt, i.projectId, i.label, i.isWork])).toEqual([
      ['2026-12-14T08:00:00.000Z', '2026-12-14T09:00:00.000Z', cm.id, 'Demo class', true],
      ['2026-12-14T09:00:00.000Z', '2026-12-14T09:30:00.000Z', null, 'Lunch', false],
    ]);
    const again = await env.bus.run('confirm_checkin_interpretation', {
      proposalId: out.proposalId,
      intervals: [],
    });
    expect(again.ok).toBe(false);
  });

  it('rejects intervals outside the period on confirm', async () => {
    withKeys();
    m.push(anthropicMsg([aText(JSON.stringify(value))]));
    const out = expectOk(await env.bus.run('interpret_checkin', { ...period, answer: 'x' }));
    const res = await env.bus.run('confirm_checkin_interpretation', {
      proposalId: out.proposalId,
      intervals: [
        {
          startAt: '2026-12-14T13:00:00.000Z',
          endAt: '2026-12-14T14:00:00.000Z',
          projectId: null,
          taskId: null,
          label: 'x',
          isWork: true,
        },
      ],
    });
    expect(res.ok ? null : res.error.code).toBe('validation_error');
  });

  it('uses the check-in row period when a checkinId is given; validates input', async () => {
    withKeys();
    const ts = env.clock.now.toISOString();
    const id = newId();
    env.db
      .insert(checkins)
      .values({
        id,
        createdAt: ts,
        updatedAt: ts,
        dueAt: period.periodEnd,
        periodStart: period.periodStart,
        periodEnd: period.periodEnd,
      })
      .run();
    m.push(anthropicMsg([aText(JSON.stringify(value))]));
    const out = expectOk(
      await env.bus.run('interpret_checkin', {
        checkinId: id,
        text: 'x',
        doingText: 'DDIA',
        nextIntent: 'gym',
      }),
    );
    expect(out).toMatchObject({ checkinId: id, ...period, answer: 'x\nDoing now: DDIA' });
    expect(JSON.stringify(m.requests[0]!.body.messages)).toContain('Doing now: DDIA');
    expectOk(
      await env.bus.run('confirm_checkin_interpretation', {
        proposalId: out.proposalId,
        intervals: out.intervals.map(({ projectName: _p, ...iv }) => iv),
      }),
    );
    // recorded on the existing check-in row (no new row for the period)
    const rows = env.db.select().from(checkins).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id, status: 'answered', responseKind: 'correct' });
    const bad = await env.bus.run('interpret_checkin', { answer: 'x' });
    expect(bad.ok ? null : bad.error.code).toBe('validation_error');
    const empty = await env.bus.run('interpret_checkin', { ...period });
    expect(empty.ok ? null : empty.error.field).toBe('text');
  });

  it('a voice reply without an OpenAI key fails with needs_key (UI falls back to text)', async () => {
    withKeys();
    const res = await env.bus.run('interpret_checkin', { ...period, audio: new Uint8Array([1, 2, 3]) });
    expect(res.ok ? null : res.error).toMatchObject({
      code: 'needs_key',
      message: expect.stringMatching(/OpenAI/),
    });
    expect(m.requests).toHaveLength(0);
  });
});

describe('checkin_feedback', () => {
  it('stores a one-line feedback on the check-in (auto mode)', async () => {
    const modes: string[] = [];
    fakeAi(env, {}, async (_input, mode) => {
      modes.push(mode);
      return 'Nice — back on plan for DDIA next.';
    });
    const ts = env.clock.now.toISOString();
    const id = newId();
    env.db
      .insert(checkins)
      .values({
        id,
        createdAt: ts,
        updatedAt: ts,
        dueAt: ts,
        periodStart: ts,
        periodEnd: ts,
        rawText: 'DDIA',
      })
      .run();
    const out = expectOk(await env.bus.run('checkin_feedback', { checkinId: id }));
    expect(out).toEqual({ feedback: 'Nice — back on plan for DDIA next.', skipped: null });
    expect(modes).toEqual(['auto']);
    expect(
      env.db
        .select()
        .from(changeLog)
        .all()
        .filter((r) => r.command === 'set_checkin_feedback')
        .map((r) => [r.entityId, r.actor]),
    ).toEqual([[id, 'system']]);
    expect(env.db.select().from(checkins).where(eq(checkins.id, id)).get()!.aiFeedback).toBe(out.feedback);
    // already has feedback → no second request
    expect(expectOk(await env.bus.run('checkin_feedback', { checkinId: id })).skipped).toBe('already');
    expect(modes).toHaveLength(1);
  });

  it('never fails the caller: cap reached or no key → feedback null', async () => {
    fakeAi(env, {}, async () => {
      throw new AutoCapReachedError(50);
    });
    expect(expectOk(await env.bus.run('checkin_feedback', { answer: 'x' }))).toEqual({
      feedback: null,
      skipped: 'cap_reached',
    });
    realAi(env, m.fetch);
    expect(expectOk(await env.bus.run('checkin_feedback', { answer: 'x' }))).toEqual({
      feedback: null,
      skipped: 'needs_key',
    });
    expect(expectOk(await env.bus.run('checkin_feedback', {})).skipped).toBe('no_answer');
  });
});

describe('get_ai_usage', () => {
  it('sums calls, tokens and cost for today and this month (local days)', async () => {
    const row = (at: string, mode: 'auto' | 'manual', req: string, cost: number | null) => {
      const ts = env.clock.now.toISOString();
      env.db
        .insert(aiUsage)
        .values({
          id: newId(),
          createdAt: ts,
          updatedAt: ts,
          at,
          purpose: 'chat',
          mode,
          requestId: req,
          model: 'm',
          inputTokens: 100,
          outputTokens: 10,
          estCostUsd: cost,
        })
        .run();
    };
    row('2026-12-14T08:00:00.000Z', 'auto', 'a', 0.01);
    row('2026-12-14T08:00:01.000Z', 'auto', 'a', 0.02);
    row('2026-12-14T09:00:00.000Z', 'manual', 'b', null);
    row('2026-12-02T09:00:00.000Z', 'manual', 'c', 0.5);
    row('2026-11-20T09:00:00.000Z', 'manual', 'd', 9);
    const out = expectOk(await env.bus.run('get_ai_usage', {}));
    expect(out.today).toEqual({
      calls: 3,
      requests: 2,
      autoRequests: 1,
      inputTokens: 300,
      outputTokens: 30,
      costUsd: 0.03,
      costIncomplete: true,
    });
    expect(out.month).toMatchObject({ calls: 4, costUsd: 0.53 });
    expect(out).toMatchObject({ cap: 50, autoRemaining: 49 });
  });
});
