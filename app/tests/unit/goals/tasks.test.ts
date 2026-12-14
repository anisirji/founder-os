import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { changeLog, tasks } from '@core/db/schema';
import { discoverCommands } from '@core/bus/registry';
import { createTestEnv, expectOk, fail, MONDAY_0900_IST, projectId, undo, type TestEnv } from './helpers';

let env: TestEnv;
beforeEach(() => {
  env = createTestEnv({ now: MONDAY_0900_IST });
});
afterEach(() => env.close());

describe('create_task', () => {
  it('creates a task with defaults and indexes it for search', async () => {
    const t = expectOk(await env.bus.run('create_task', { title: '  Fix login  ', estimateMin: 45 }));
    expect(t).toMatchObject({
      title: 'Fix login',
      status: 'todo',
      priority: 3,
      estimateMin: 45,
      blocked: false,
    });
    expect(t.completedAt).toBeNull();
    const hits = env.sqlite.prepare(`SELECT ref_id FROM fts_docs WHERE fts_docs MATCH '"login"*'`).all();
    expect(hits).toEqual([{ ref_id: t.id }]);
  });

  it('rejects an empty title with field and writes nothing (S1-08)', async () => {
    const err = await fail(env, 'create_task', { title: '   ' });
    expect(err).toMatchObject({ code: 'validation_error', field: 'title' });
    expect(env.db.select().from(tasks).all()).toHaveLength(0);
  });

  it('validates estimate, priority, due date and references', async () => {
    expect((await fail(env, 'create_task', { title: 'x', estimateMin: 0 })).field).toBe('estimateMin');
    expect((await fail(env, 'create_task', { title: 'x', priority: 5 })).field).toBe('priority');
    expect((await fail(env, 'create_task', { title: 'x', dueAt: 'tomorrow' })).field).toBe('dueAt');
    expect((await fail(env, 'create_task', { title: 'x', projectId: 'nope' })).code).toBe('not_found');
  });

  it('inherits the project from its goal and refuses a goal of another project', async () => {
    const career = projectId(env, 'Career');
    const g = expectOk(await env.bus.run('create_goal', { title: 'Job', projectId: career }));
    const t = expectOk(await env.bus.run('create_task', { title: 'Apply', goalId: g.id }));
    expect(t.projectId).toBe(career);
    const err = await fail(env, 'create_task', {
      title: 'x',
      goalId: g.id,
      projectId: projectId(env, 'Learning'),
    });
    expect(err).toMatchObject({ code: 'validation_error', field: 'goalId' });
  });

  it('accepts importer inputs (status done + completedAt, sourceImportId) and normalises times to UTC', async () => {
    const t = expectOk(
      await env.bus.run('create_task', {
        title: 'Old',
        status: 'done',
        completedAt: '2026-12-10T10:00:00+05:30',
        dueAt: '2026-12-10T12:00:00+05:30',
        sourceImportId: 'imp-1',
      }),
    );
    expect(t).toMatchObject({
      status: 'done',
      completedAt: '2026-12-10T04:30:00.000Z',
      dueAt: '2026-12-10T06:30:00.000Z',
      sourceImportId: 'imp-1',
    });
  });

  it('is undoable', async () => {
    const t = expectOk(await env.bus.run('create_task', { title: 'Undo me' }));
    await undo(env);
    expect(env.db.select().from(tasks).where(eq(tasks.id, t.id)).get()).toBeUndefined();
  });

  it('is exposed to MCP and AI per SPEC §11', () => {
    const cmds = new Map(discoverCommands().map((c) => [c.name, c]));
    expect(cmds.get('create_task')?.exposeToMcp).toBe(true);
    expect(cmds.get('create_goal')?.exposeToMcp).toBe(true);
    expect(cmds.get('parse_palette')?.exposeToAi).toBe(false);
    for (const name of ['update_task', 'list_tasks', 'park_task', 'create_job_application', 'create_lead'])
      expect(cmds.get(name)?.exposeToMcp ?? false).toBe(false);
  });
});

describe('task status commands', () => {
  it('complete_task stamps completedAt = now and is idempotent; undo restores (S2-04)', async () => {
    const t = expectOk(await env.bus.run('create_task', { title: 'Ship' }));
    env.clock.now = new Date('2026-12-14T05:00:00.000Z');
    const done = expectOk(await env.bus.run('complete_task', { id: t.id }));
    expect(done).toMatchObject({ status: 'done', completedAt: '2026-12-14T05:00:00.000Z' });
    env.clock.now = new Date('2026-12-14T06:00:00.000Z');
    const again = expectOk(await env.bus.run('complete_task', { id: t.id }));
    expect(again.completedAt).toBe('2026-12-14T05:00:00.000Z');
    const logs = env.db.select().from(changeLog).where(eq(changeLog.command, 'complete_task')).all();
    expect(logs).toHaveLength(1);
    await undo(env);
    expect(env.db.select().from(tasks).where(eq(tasks.id, t.id)).get()).toMatchObject({
      status: 'todo',
      completedAt: null,
    });
  });

  it('drop_task keeps the row; park/reopen move it to and from the Not now list', async () => {
    const t = expectOk(await env.bus.run('create_task', { title: 'Maybe' }));
    expect(expectOk(await env.bus.run('drop_task', { id: t.id })).status).toBe('dropped');
    expect(env.db.select().from(tasks).where(eq(tasks.id, t.id)).get()?.deletedAt).toBeNull();
    expect(expectOk(await env.bus.run('park_task', { id: t.id })).status).toBe('parked');
    expect(expectOk(await env.bus.run('list_tasks', { status: 'parked' })).map((x) => x.id)).toEqual([t.id]);
    expect(expectOk(await env.bus.run('list_tasks', {}))).toHaveLength(0);
    expect(expectOk(await env.bus.run('reopen_task', { id: t.id })).status).toBe('todo');
    await undo(env);
    expect(env.db.select().from(tasks).where(eq(tasks.id, t.id)).get()?.status).toBe('parked');
  });

  it('status commands refuse unknown ids', async () => {
    for (const name of ['complete_task', 'drop_task', 'park_task', 'reopen_task'])
      expect((await fail(env, name, { id: 'missing' })).code).toBe('not_found');
  });
});

describe('update_task', () => {
  it('patches given fields, clears with null and stamps completedAt on done', async () => {
    const t = expectOk(
      await env.bus.run('create_task', { title: 'A', estimateMin: 30, nextAction: 'Open file' }),
    );
    const u = expectOk(
      await env.bus.run('update_task', {
        id: t.id,
        title: 'B',
        estimateMin: null,
        status: 'done',
        blocked: true,
      }),
    );
    expect(u).toMatchObject({
      title: 'B',
      estimateMin: null,
      nextAction: 'Open file',
      status: 'done',
      blocked: true,
    });
    expect(u.completedAt).toBe(MONDAY_0900_IST.toISOString());
    const back = expectOk(await env.bus.run('update_task', { id: t.id, status: 'todo' }));
    expect(back.completedAt).toBeNull();
    expect((await fail(env, 'update_task', { id: t.id, title: '' })).field).toBe('title');
    await undo(env);
    expect(env.db.select().from(tasks).where(eq(tasks.id, t.id)).get()?.status).toBe('done');
  });
});

describe('list_tasks', () => {
  it('filters by status, project, goal and text', async () => {
    const bs = projectId(env, 'Learning');
    const a = expectOk(
      await env.bus.run('create_task', { title: 'Fix driver login', projectId: bs, priority: 1 }),
    );
    const b = expectOk(await env.bus.run('create_task', { title: 'Write invoice' }));
    expectOk(await env.bus.run('complete_task', { id: b.id }));
    expect(expectOk(await env.bus.run('list_tasks', {})).map((t) => t.id)).toEqual([a.id]);
    expect(expectOk(await env.bus.run('list_tasks', { status: 'all' }))).toHaveLength(2);
    expect(expectOk(await env.bus.run('list_tasks', { status: 'done' })).map((t) => t.id)).toEqual([b.id]);
    expect(expectOk(await env.bus.run('list_tasks', { projectId: bs })).map((t) => t.id)).toEqual([a.id]);
    expect(expectOk(await env.bus.run('list_tasks', { status: 'all', search: 'invoice' }))).toHaveLength(1);
  });
});

describe('get_next_action (SPEC §13)', () => {
  it('ranks overdue goal work first, penalises blocked tasks and leaves the reason to AI', async () => {
    const g = expectOk(await env.bus.run('create_goal', { title: 'Job', weeklyCommitMinutes: 600 }));
    const old = expectOk(await env.bus.run('create_task', { title: 'Someday' }));
    const urgent = expectOk(
      await env.bus.run('create_task', { title: 'Send CV', goalId: g.id, dueAt: '2026-12-14T02:00:00.000Z' }),
    );
    const blocked = expectOk(
      await env.bus.run('create_task', { title: 'Wait', dueAt: '2026-12-14T02:00:00.000Z', blocked: true }),
    );
    const r = expectOk(await env.bus.run('get_next_action', {}));
    expect(r.suggestion?.taskId).toBe(urgent.id);
    expect(r.reason).toBeNull();
    expect(r.ranked.map((x) => x.taskId)).toEqual([urgent.id, blocked.id, old.id]);
    expect(r.suggestion?.terms.deadlineUrgency).toBe(1);
  });

  it('returns null when nothing is eligible', async () => {
    expect(expectOk(await env.bus.run('get_next_action', {})).suggestion).toBeNull();
  });
});

describe('triage_task (DECISIONS §16)', () => {
  it('prioritises deadlines and interviews, schedules active missions, parks the rest', async () => {
    const pd = projectId(env, 'Personal');
    expectOk(await env.bus.run('set_project_status', { id: pd, status: 'queued' }));
    const tri = async (input: Record<string, unknown>) =>
      expectOk(await env.bus.run('triage_task', { title: 'x', ...input })).decision;
    expect(await tri({ title: 'Prepare for Acme interview' })).toBe('prioritise');
    expect(await tri({ dueAt: '2026-12-15T10:00:00.000Z' })).toBe('prioritise');
    expect(await tri({ projectId: projectId(env, 'Learning') })).toBe('schedule');
    expect(await tri({ title: 'Send invoice to client' })).toBe('schedule');
    expect(await tri({ title: 'Polish settings', projectId: pd })).toBe('park');
    expect(await tri({ title: 'TV remote controller idea' })).toBe('park');
    expect(await tri({ dueAt: '2026-12-30T10:00:00.000Z', title: 'Redesign' })).toBe('park');
  });
});

describe('parse_palette', () => {
  it('parses quick-add text locally into camelCase create_task input (S2-02)', async () => {
    const r = expectOk(
      await env.bus.run('parse_palette', { text: 'add task Fix Learning driver login 45m Learning' }),
    );
    expect(r).toMatchObject({
      kind: 'command',
      command: 'create_task',
      input: { title: 'Fix Learning driver login', estimateMin: 45, projectId: projectId(env, 'Learning') },
    });
  });

  it('parses goal progress by indicator name and falls back to AI otherwise', async () => {
    const g = expectOk(
      await env.bus.run('create_goal', {
        title: 'Secure a new job',
        indicators: [{ name: 'Applications', weeklyTarget: 50 }],
      }),
    );
    const r = expectOk(await env.bus.run('parse_palette', { text: 'log 3 applications' }));
    expect(r).toMatchObject({
      command: 'log_goal_progress',
      input: { goalId: g.id, valueDelta: 3, indicatorId: g.indicators[0]!.id },
    });
    const fb = expectOk(await env.bus.run('parse_palette', { text: 'what should I do now?' }));
    expect(fb).toMatchObject({ kind: 'fallback', command: null, reason: 'unrecognized' });
  });
});
