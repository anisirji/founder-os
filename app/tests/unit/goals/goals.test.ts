import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { goalIndicators, goalProgress, goals, projects } from '@core/db/schema';
import {
  createTestEnv,
  expectOk,
  fail,
  insertInterval,
  MONDAY_0900_IST,
  projectId,
  undo,
  type TestEnv,
} from './helpers';

let env: TestEnv;
beforeEach(() => {
  env = createTestEnv({ now: MONDAY_0900_IST });
});
afterEach(() => env.close());

const goalRow = (id: string) => env.db.select().from(goals).where(eq(goals.id, id)).get();

describe('create_goal (S2-03)', () => {
  it('rejects a numeric goal without a target, with the field', async () => {
    const err = await fail(env, 'create_goal', { title: 'Apps', kind: 'numeric' });
    expect(err).toMatchObject({ code: 'validation_error', field: 'targetValue' });
    expect(env.db.select().from(goals).all()).toHaveLength(0);
  });

  it('requires weekly commit to be a whole number ≥ 0', async () => {
    expect((await fail(env, 'create_goal', { title: 'x', weeklyCommitMinutes: -5 })).field).toBe(
      'weeklyCommitMinutes',
    );
    expect((await fail(env, 'create_goal', { title: 'x', weeklyCommitMinutes: 1.5 })).field).toBe(
      'weeklyCommitMinutes',
    );
    expect((await fail(env, 'create_goal', { title: 'x', deadline: '2026-02-30' })).field).toBe('deadline');
  });

  it('creates a binary goal with indicators; undo removes both', async () => {
    const g = expectOk(
      await env.bus.run('create_goal', {
        title: 'Secure a new job',
        projectId: projectId(env, 'Career'),
        weeklyCommitMinutes: 0,
        indicators: [
          { name: 'Applications', weeklyTarget: 50 },
          { name: 'Follow-ups', weeklyTarget: 8 },
        ],
      }),
    );
    expect(g).toMatchObject({ kind: 'binary', status: 'active', targetValue: null, currentValue: 0 });
    expect(g.indicators.map((i) => i.name)).toEqual(['Applications', 'Follow-ups']);
    await undo(env);
    expect(env.db.select().from(goals).all()).toHaveLength(0);
    expect(env.db.select().from(goalIndicators).all()).toHaveLength(0);
  });
});

describe('log_goal_progress (S2-05)', () => {
  it('adds the delta to a numeric goal with evidence; undo restores both', async () => {
    const g = expectOk(
      await env.bus.run('create_goal', {
        title: 'Apps',
        kind: 'numeric',
        targetValue: 200,
        unit: 'applications',
      }),
    );
    const t = expectOk(await env.bus.run('create_task', { title: 'Apply', goalId: g.id }));
    const p = expectOk(
      await env.bus.run('log_goal_progress', {
        goalId: g.id,
        valueDelta: 3,
        note: 'Three',
        evidenceRef: t.id,
      }),
    );
    expect(p).toMatchObject({ valueDelta: 3, evidenceRef: t.id, date: '2026-12-14', goalCurrentValue: 3 });
    expect(goalRow(g.id)?.currentValue).toBe(3);
    await undo(env);
    expect(goalRow(g.id)?.currentValue).toBe(0);
    expect(env.db.select().from(goalProgress).all()).toHaveLength(0);
  });

  it('indicator progress counts this week but does not change the result', async () => {
    const g = expectOk(
      await env.bus.run('create_goal', {
        title: 'Job',
        indicators: [{ name: 'Applications', weeklyTarget: 50 }],
      }),
    );
    const ind = g.indicators[0]!;
    expectOk(await env.bus.run('log_goal_progress', { goalId: g.id, indicatorId: ind.id, valueDelta: 4 }));
    // last week's entry is not counted for this week
    expectOk(
      await env.bus.run('log_goal_progress', {
        goalId: g.id,
        indicatorId: ind.id,
        valueDelta: 9,
        date: '2026-12-13',
      }),
    );
    const [card] = expectOk(await env.bus.run('list_goals', {}));
    expect(card!.indicators).toEqual([{ id: ind.id, name: 'Applications', weeklyTarget: 50, thisWeek: 4 }]);
    expect(card!.done).toBe(false);
    expect(goalRow(g.id)?.currentValue).toBe(0);
  });

  it('rejects zero, unknown goals and indicators of other goals', async () => {
    const a = expectOk(
      await env.bus.run('create_goal', { title: 'A', indicators: [{ name: 'X', weeklyTarget: 1 }] }),
    );
    const b = expectOk(await env.bus.run('create_goal', { title: 'B' }));
    expect((await fail(env, 'log_goal_progress', { goalId: a.id, valueDelta: 0 })).field).toBe('valueDelta');
    // a note-only entry (inbox "note" update) may log 0
    expectOk(
      await env.bus.run('log_goal_progress', { goalId: a.id, valueDelta: 0, note: 'Talked to a recruiter' }),
    );
    expect((await fail(env, 'log_goal_progress', { goalId: 'nope', valueDelta: 1 })).code).toBe('not_found');
    const err = await fail(env, 'log_goal_progress', {
      goalId: b.id,
      valueDelta: 1,
      indicatorId: a.indicators[0]!.id,
    });
    expect(err).toMatchObject({ code: 'validation_error', field: 'indicatorId' });
  });

  it('delete_goal_progress removes the entry and its value', async () => {
    const g = expectOk(await env.bus.run('create_goal', { title: 'N', kind: 'numeric', targetValue: 10 }));
    const p = expectOk(await env.bus.run('log_goal_progress', { goalId: g.id, valueDelta: 4 }));
    expectOk(await env.bus.run('delete_goal_progress', { id: p.id }));
    expect(goalRow(g.id)?.currentValue).toBe(0);
    await undo(env);
    expect(goalRow(g.id)?.currentValue).toBe(4);
  });
});

describe('update_goal / set_goal_status / indicators', () => {
  it('patches fields, keeps numeric goals valid and is undoable', async () => {
    const g = expectOk(await env.bus.run('create_goal', { title: 'G' }));
    expect((await fail(env, 'update_goal', { id: g.id, kind: 'numeric' })).field).toBe('targetValue');
    const u = expectOk(
      await env.bus.run('update_goal', { id: g.id, kind: 'numeric', targetValue: 20, unit: 'interviews' }),
    );
    expect(u).toMatchObject({ kind: 'numeric', targetValue: 20, unit: 'interviews' });
    const s = expectOk(await env.bus.run('set_goal_status', { id: g.id, status: 'paused' }));
    expect(s.status).toBe('paused');
    await undo(env);
    expect(goalRow(g.id)?.status).toBe('active');
    expect((await fail(env, 'set_goal_status', { id: g.id, status: 'nope' })).field).toBe('status');
  });

  it('adds, updates and removes indicators', async () => {
    const g = expectOk(await env.bus.run('create_goal', { title: 'G' }));
    const i = expectOk(
      await env.bus.run('add_goal_indicator', { goalId: g.id, name: 'Calls', weeklyTarget: 20 }),
    );
    expect(
      expectOk(await env.bus.run('update_goal_indicator', { id: i.id, weeklyTarget: 30 })).weeklyTarget,
    ).toBe(30);
    expectOk(await env.bus.run('delete_goal_indicator', { id: i.id }));
    expect(expectOk(await env.bus.run('list_goals', {}))[0]!.indicators).toEqual([]);
    await undo(env);
    expect(expectOk(await env.bus.run('list_goals', {}))[0]!.indicators).toHaveLength(1);
    expect((await fail(env, 'add_goal_indicator', { goalId: g.id, name: '', weeklyTarget: 1 })).field).toBe(
      'name',
    );
  });
});

describe('list_goals / get_goal', () => {
  it('computes effort this week via task or project (§9) and lists open tasks', async () => {
    const career = projectId(env, 'Career');
    const g = expectOk(
      await env.bus.run('create_goal', { title: 'Job', projectId: career, weeklyCommitMinutes: 600 }),
    );
    const other = expectOk(await env.bus.run('create_goal', { title: 'DSA', projectId: career }));
    const t1 = expectOk(await env.bus.run('create_task', { title: 'Apply', goalId: g.id, estimateMin: 60 }));
    const t2 = expectOk(await env.bus.run('create_task', { title: 'Graphs', goalId: other.id }));
    const done = expectOk(await env.bus.run('create_task', { title: 'Done', goalId: g.id }));
    expectOk(await env.bus.run('complete_task', { id: done.id }));
    // via task: 60 min; via project (no task): 30 min; other goal's task: not counted; last week: not counted
    insertInterval(env, {
      startAt: '2026-12-14T03:30:00.000Z',
      endAt: '2026-12-14T04:30:00.000Z',
      taskId: t1.id,
      projectId: career,
    });
    insertInterval(env, {
      startAt: '2026-12-14T05:00:00.000Z',
      endAt: '2026-12-14T05:30:00.000Z',
      projectId: career,
    });
    insertInterval(env, {
      startAt: '2026-12-14T06:00:00.000Z',
      endAt: '2026-12-14T07:00:00.000Z',
      taskId: t2.id,
      projectId: career,
    });
    insertInterval(env, {
      startAt: '2026-12-10T06:00:00.000Z',
      endAt: '2026-12-10T07:00:00.000Z',
      taskId: t1.id,
      projectId: career,
    });
    insertInterval(env, {
      startAt: '2026-12-14T08:00:00.000Z',
      endAt: '2026-12-14T09:00:00.000Z',
      taskId: t1.id,
      source: 'suggested',
    });

    const cards = expectOk(await env.bus.run('list_goals', {}));
    const card = cards.find((c) => c.id === g.id)!;
    expect(card).toMatchObject({ effortMinutes: 90, weeklyCommitMinutes: 600 });
    expect(card.openTasks.map((t) => t.id)).toEqual([t1.id]);
    expect(card.weekStart).toBe('2026-12-13T18:30:00.000Z');

    const detail = expectOk(await env.bus.run('get_goal', { id: g.id }));
    expect(detail.weeklyEffort).toHaveLength(6);
    expect(detail.weeklyEffort.at(-1)).toMatchObject({ weekLabel: '2026-12-14', minutes: 90 });
    expect(detail.weeklyEffort.at(-2)).toMatchObject({ weekLabel: '2026-12-07', minutes: 60 });
    expect(detail.activity).toHaveLength(3);
    expect(detail.tasks.map((t) => t.title).sort()).toEqual(['Apply', 'Done']);
  });

  it('filters by status and reports numeric ratio and done', async () => {
    const n = expectOk(await env.bus.run('create_goal', { title: 'N', kind: 'numeric', targetValue: 4 }));
    expectOk(await env.bus.run('log_goal_progress', { goalId: n.id, valueDelta: 4 }));
    const p = expectOk(await env.bus.run('create_goal', { title: 'Paused', status: 'paused' }));
    const active = expectOk(await env.bus.run('list_goals', {}));
    expect(active.map((g) => g.id)).toEqual([n.id]);
    expect(active[0]).toMatchObject({ ratio: 1, done: true, currentValue: 4 });
    expect(expectOk(await env.bus.run('list_goals', { status: 'paused' })).map((g) => g.id)).toEqual([p.id]);
    expect(expectOk(await env.bus.run('list_goals', { status: 'all' }))).toHaveLength(2);
    expect((await fail(env, 'get_goal', { id: 'missing' })).code).toBe('not_found');
  });
});

describe('projects: focus limits (DECISIONS §16)', () => {
  it('warns (never blocks) above 3 active projects and groups by status', async () => {
    const pd = projectId(env, 'Personal');
    const cm = projectId(env, 'Client work');
    const q = expectOk(await env.bus.run('set_project_status', { id: pd, status: 'queued' }));
    expect(q).toMatchObject({ activeCount: 4, warning: null });
    expectOk(await env.bus.run('set_project_status', { id: cm, status: 'frozen' }));
    let focus = expectOk(await env.bus.run('get_focus_status', {}));
    expect(focus).toMatchObject({ activeCount: 3, maxActive: 3, warning: null });
    expect(focus.queued.map((p) => p.id)).toEqual([pd]);
    expect(focus.frozen.map((p) => p.id)).toEqual([cm]);
    const back = expectOk(await env.bus.run('set_project_status', { id: pd, status: 'active' }));
    expect(back.activeCount).toBe(4);
    expect(back.warning).toMatch(/4 active projects/);
    focus = expectOk(await env.bus.run('get_focus_status', {}));
    expect(focus.warning).not.toBeNull();
    await undo(env);
    expect(env.db.select().from(projects).where(eq(projects.id, pd)).get()?.status).toBe('queued');
  });

  it('update_project renames with clash detection; create_project accepts status', async () => {
    const bs = projectId(env, 'Learning');
    expect((await fail(env, 'update_project', { id: bs, name: 'career' })).code).toBe('conflict');
    expect(
      expectOk(await env.bus.run('update_project', { id: bs, name: 'Learning Driver', archived: true })),
    ).toMatchObject({ name: 'Learning Driver', archived: true });
    expect(expectOk(await env.bus.run('create_project', { name: 'Side', status: 'frozen' })).status).toBe(
      'frozen',
    );
    await undo(env);
    await undo(env);
    expect(env.db.select().from(projects).where(eq(projects.id, bs)).get()?.name).toBe('Learning');
  });
});
