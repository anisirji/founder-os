/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import {
  BANNED_WORDS,
  CHAT_SYSTEM,
  CHECKIN_SYSTEM,
  INBOX_SYSTEM,
  PLAN_DAY_SYSTEM,
  REVIEW_SYSTEM,
  buildInboxInput,
  buildReviewInput,
  createContextBuilder,
  makeCheckinSchema,
  makeInboxExtractionSchema,
  makeReviewSchema,
  toProviderSchema,
} from '@core/ai/index.js';

describe('prompt wording', () => {
  it('every system prompt carries the plan-match rule and never praises "productive" time', () => {
    for (const p of [CHAT_SYSTEM, CHECKIN_SYSTEM, INBOX_SYSTEM, PLAN_DAY_SYSTEM, REVIEW_SYSTEM]) {
      expect(p).toContain('plan match');
      // only mention of "productive" is the prohibition itself
      expect(p.match(/\bproductive\b/g)?.length).toBe(1);
      expect(p).toMatch(/Never use the words "productive"/);
      // byte-stable: no timestamps baked in
      expect(p).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    }
  });
  it('banned-word regex', () => {
    expect(BANNED_WORDS.test('a productive day')).toBe(true);
    expect(BANNED_WORDS.test('Productivity was high')).toBe(true);
    expect(BANNED_WORDS.test('plan match was 80%')).toBe(false);
  });
});

describe('inbox extraction schema', () => {
  const S = makeInboxExtractionSchema(['Career', 'Learning']);
  const ok = {
    tasks: [
      {
        title: 'Fix login',
        next_action: null,
        done_when: null,
        project: 'Learning',
        goal: null,
        estimate_min: 90,
        priority: null,
        due_at: null,
        evidence: 'fix learning login',
      },
    ],
    goals: [],
    events: [],
    updates: [],
  };
  it('accepts valid output and restricts project to known names', () => {
    expect(S.safeParse(ok).success).toBe(true);
    expect(S.safeParse({ ...ok, tasks: [{ ...ok.tasks[0], project: 'Unknown' }] }).success).toBe(false);
  });
  it('converts cleanly for both strict dialects', () => {
    expect(toProviderSchema(S, 'anthropic-structured').strictCompatible).toBe(true);
    const o = toProviderSchema(S, 'openai-strict');
    expect(o.strictCompatible).toBe(true);
    const task = (o.schema.properties as any).tasks.items;
    expect(task.properties.project.anyOf ?? task.properties.project.enum).toBeDefined();
  });
  it('builds multimodal input with context first and images before the text', () => {
    const parts = buildInboxInput({
      context: '<context/>',
      text: 'call Riya',
      images: [{ mediaType: 'image/png', data: 'AA' }],
      alreadyAccepted: ['Call Riya'],
    });
    expect(parts.map((p) => p.type)).toEqual(['text', 'image', 'text']);
    expect((parts[2] as any).text).toContain('do not repeat');
  });
});

describe('check-in interpretation schema', () => {
  const S = makeCheckinSchema({ start: '2026-12-14T04:30:00Z', end: '2026-12-14T05:30:00Z' }, [
    'Career',
    'Client work',
  ]);
  const iv = (start: string, end: string) => ({
    start,
    end,
    project: 'Career',
    task: null,
    label: 'prep',
    is_work: true,
  });
  it('accepts intervals inside the period', () => {
    expect(
      S.safeParse({
        intervals: [iv('2026-12-14T04:30:00Z', '2026-12-14T05:00:00Z')],
        reason: 'followed plan',
        next_intent: null,
      }).success,
    ).toBe(true);
  });
  it('rejects outside-period, reversed and overlapping intervals', () => {
    const bad = (intervals: unknown[]) => S.safeParse({ intervals, reason: 'r', next_intent: null }).success;
    expect(bad([iv('2026-12-14T03:00:00Z', '2026-12-14T04:00:00Z')])).toBe(false);
    expect(bad([iv('2026-12-14T05:00:00Z', '2026-12-14T04:40:00Z')])).toBe(false);
    expect(
      bad([
        iv('2026-12-14T04:30:00+00:00', '2026-12-14T05:10:00Z'),
        iv('2026-12-14T05:00:00Z', '2026-12-14T05:30:00Z'),
      ]),
    ).toBe(false);
  });
});

describe('review schema', () => {
  const S = makeReviewSchema(['m:plan_match', 'act_1', 'blk_2'], ['move_block']);
  const good = {
    summary: [{ text: 'Plan match was 72%.', evidence_ids: ['m:plan_match'] }],
    suggestion: {
      text: 'Move Client work after the interview.',
      evidence_ids: ['blk_2'],
      action: { command: 'move_block', input_json: '{"id":"blk_2"}' },
    },
  };
  it('accepts cited, ≤5 sentences, exactly one suggestion', () => {
    expect(S.safeParse(good).success).toBe(true);
  });
  it('rejects unknown evidence, missing citations, >5 sentences, "productive", bad action json', () => {
    const r = (v: unknown) => S.safeParse(v).success;
    expect(r({ ...good, summary: [{ text: 'x', evidence_ids: ['act_99'] }] })).toBe(false);
    expect(r({ ...good, summary: [{ text: 'x', evidence_ids: [] }] })).toBe(false);
    expect(r({ ...good, summary: Array(6).fill(good.summary[0]) })).toBe(false);
    expect(r({ ...good, summary: [{ text: 'A productive day.', evidence_ids: ['act_1'] }] })).toBe(false);
    expect(
      r({
        ...good,
        suggestion: { ...good.suggestion, action: { command: 'move_block', input_json: '[1]' } },
      }),
    ).toBe(false);
    expect(
      r({
        ...good,
        suggestion: { ...good.suggestion, action: { command: 'delete_everything', input_json: '{}' } },
      }),
    ).toBe(false);
  });
  it('review input lists metrics and evidence ids', () => {
    const t = buildReviewInput({
      period: 'week',
      start: 's',
      end: 'e',
      metrics: { plan_match: 0.72, untracked_min: null },
      evidence: [{ id: 'act_1', fact: 'Recorded 2h on Client work' }],
    });
    expect(t).toContain('plan_match: 0.72');
    expect(t).toContain('untracked_min: n/a');
    expect(t).toContain('[act_1] Recorded 2h on Client work');
  });
});

describe('context builder', () => {
  const build = createContextBuilder(
    {
      now: () => new Date('2026-12-14T04:35:00Z'),
      timezone: () => 'Asia/Kolkata',
      getProjects: () => [
        { id: 'p1', name: 'Career', area: 'career' },
        { id: 'p2', name: 'Learning', area: 'business' },
      ],
      getPreferences: () => [{ key: 'deep_work_morning', value: true }],
      getActiveGoals: () =>
        Array.from({ length: 15 }, (_, i) => ({
          id: `g${i}`,
          title: `Goal ${i}`,
          kind: 'numeric' as const,
          target_value: 10,
          current_value: i,
          unit: 'apps',
          weekly_commit_minutes: 120,
          effort_this_week_min: 30,
        })),
      getTodayPlan: () => [
        {
          id: 'b2',
          title: 'Learning login',
          project: 'Learning',
          start_at: '2026-12-14T06:30:00Z',
          end_at: '2026-12-14T08:00:00Z',
          kind: 'flexible' as const,
        },
        {
          id: 'b1',
          title: 'Interview',
          project: 'Career',
          start_at: '2026-12-14T04:30:00Z',
          end_at: '2026-12-14T05:30:00Z',
          kind: 'meeting' as const,
          protected: true,
        },
      ],
      getCurrentSession: () => ({
        id: 's1',
        task_title: 'Interview prep',
        project: 'Career',
        started_at: '2026-12-14T04:00:00Z',
        state: 'running' as const,
        elapsed_min: 35,
      }),
      getWorkingHours: () => 'Mon-Sat 09:00-19:00',
    },
    { goals: 10 },
  );

  it('is compact, local-time, sorted, limited and marks locked blocks', async () => {
    const c = await build();
    expect(c.text).toContain('now: 2026-12-14T10:05:00+05:30 (Mon)');
    expect(c.text).toContain('timezone: Asia/Kolkata');
    expect(c.text).toContain('projects: Career [career]; Learning [business]');
    expect(c.text).toContain('active_goals (showing 10 of 15)');
    expect(c.text).toContain('progress=3/10 apps');
    expect(c.text).toContain('weekly_commit=120m (done 30m)');
    const i1 = c.text.indexOf('10:00-11:00 id=b1 [meeting locked]');
    const i2 = c.text.indexOf('12:00-13:30 id=b2 [flexible]');
    expect(i1).toBeGreaterThan(0);
    expect(i2).toBeGreaterThan(i1);
    expect(c.text).toContain('current_session: running 35m on "Interview prep" project=Career since 09:30');
    expect(c.projectNames).toEqual(['Career', 'Learning']);
    expect(c.text.length).toBeLessThan(2500);
  });

  it('sections can be limited (no fetcher calls for skipped sections)', async () => {
    let called = false;
    const b = createContextBuilder({
      now: () => new Date(0),
      timezone: () => 'UTC',
      getProjects: () => [],
      getPreferences: () => {
        called = true;
        return [];
      },
      getActiveGoals: () => [],
      getTodayPlan: () => [],
      getCurrentSession: () => null,
    });
    const c = await b({ sections: ['projects', 'plan'] });
    expect(called).toBe(false);
    expect(c.sections).toEqual(['projects', 'plan']);
    expect(c.text).not.toContain('preferences');
  });
});
