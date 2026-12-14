/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyImport, importAnios, prepareImport } from '@core/importexport';
import { createFakeApp } from './helpers/fakeApp';

const weekly = readFileSync(
  new URL('../../../src/core/importexport/examples/weekly-plan.anios.json', import.meta.url),
  'utf8',
);

const file = (operations: unknown[], extra: Record<string, unknown> = {}) => ({
  schema_version: '1.0',
  import_id: 'imp-test-0001',
  timezone: 'Asia/Kolkata',
  source: { kind: 'manual' },
  operations,
  ...extra,
});

describe('prepareImport (preview)', () => {
  it('summarises the weekly example', () => {
    const app = createFakeApp({ seedProjects: true });
    const r = prepareImport({ data: weekly, fileName: 'weekly-plan.anios.json' }, app.deps);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.status).toBe('ready');
    expect(r.preview.summary).toBe(
      'Will create 7 tasks, 2 goals, 9 blocks; record 1 check-in; log 1 goal progress entry; capture 1 inbox item',
    );
    expect(r.preview.new_projects).toEqual([]);
    expect(app.counts().tasks).toBe(0); // preview writes nothing
  });

  it('matches the spec wording for tasks/goals/blocks', () => {
    const app = createFakeApp({ seedProjects: true });
    const ops = [
      ...Array.from({ length: 6 }, (_, i) => ({ op: 'create_task', data: { title: `T${i}` } })),
      ...Array.from({ length: 2 }, (_, i) => ({ op: 'create_goal', data: { title: `G${i}` } })),
      ...Array.from({ length: 4 }, (_, i) => ({
        op: 'create_block',
        data: { title: `B${i}`, start_at: `2026-12-15T0${i + 1}:00`, end_at: `2026-12-15T0${i + 1}:30` },
      })),
    ];
    const r = prepareImport({ data: file(ops) }, app.deps);
    expect(r.ok && r.preview.summary).toBe('Will create 6 tasks, 2 goals, 4 blocks');
  });

  it('warns about new projects, reuses existing ones and flags overlaps', () => {
    const app = createFakeApp({ seedProjects: true });
    const r = prepareImport(
      {
        data: file([
          { op: 'create_project', data: { name: 'career', area: 'career' } },
          { op: 'create_task', data: { title: 'A', project: 'Side Quest' } },
          { op: 'create_task', data: { title: 'B', project: 'side quest' } },
          {
            op: 'create_block',
            data: { title: 'X', start_at: '2026-12-15T09:00', end_at: '2026-12-15T10:00' },
          },
          {
            op: 'create_block',
            data: { title: 'Y', start_at: '2026-12-15T09:30', end_at: '2026-12-15T10:30' },
          },
        ]),
      },
      app.deps,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.preview.new_projects).toEqual(['Side Quest']);
    expect(r.preview.counts.create_project).toBe(1);
    expect(r.preview.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining(['project_created', 'overlapping_blocks']),
    );
    expect(r.preview.notices[0]).toMatchObject({ code: 'project_exists', path: 'operations[0].data.name' });
    expect(r.preview.operations[0]).toMatchObject({ op: 'create_project', action: 'reuse' });
  });

  it('reports unknown existing ids and goal titles', () => {
    const app = createFakeApp();
    const r = prepareImport(
      {
        data: file([
          { op: 'create_task', data: { title: 'A', goal_id: '01JXXXXXXXXXXXXXXXXXXXXXXX' } },
          { op: 'log_goal_progress', data: { goal: 'Unknown goal', date: '2026-12-14', value_delta: 1 } },
        ]),
      },
      app.deps,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.map((e) => e.path)).toEqual(['operations[0].data.goal_id', 'operations[1].data.goal']);
  });
});

describe('applyImport', () => {
  it('imports the weekly example with refs, projects and UTC times', () => {
    const app = createFakeApp({ seedProjects: true });
    const r = importAnios({ data: weekly, fileName: 'weekly-plan.anios.json' }, app.deps);
    expect(r.status).toBe('applied');
    const c = app.counts();
    expect(c).toMatchObject({
      projects: 5,
      goals: 2,
      goal_indicators: 2,
      tasks: 7,
      plan_blocks: 9,
      checkins: 1,
      goal_progress: 1,
      inbox_items: 1,
      imports: 1,
    });

    const block = app.db
      .prepare(
        `SELECT b.*, t.title AS task_title, p.name AS project FROM plan_blocks b JOIN tasks t ON t.id = b.task_id
                JOIN projects p ON p.id = b.project_id WHERE t.title LIKE 'Fix Learning%'`,
      )
      .get() as any;
    expect(block).toMatchObject({
      title: 'Fix Learning driver login',
      project: 'Learning',
      start_at: '2026-12-15T08:30:00.000Z',
      end_at: '2026-12-15T10:00:00.000Z',
    });

    const task = app.db
      .prepare(
        `SELECT t.*, g.title AS goal FROM tasks t JOIN goals g ON g.id = t.goal_id WHERE t.title = 'Send 5 job applications'`,
      )
      .get() as any;
    expect(task).toMatchObject({
      goal: 'Get a senior engineering offer',
      source_import_id: 'weekplan-2026-W51',
      due_at: '2026-12-16T18:29:00.000Z',
    });

    const goal = app.db.prepare(`SELECT current_value FROM goals WHERE title LIKE 'Enrol%'`).get() as any;
    expect(goal.current_value).toBe(21);

    // every command ran as actor=import under one batch id
    expect(new Set(app.calls.map((x) => x.actor))).toEqual(new Set(['import']));
    expect(new Set(app.calls.map((x) => x.batchId)).size).toBe(1);
    if (r.status === 'applied') expect(app.calls[0]!.batchId).toBe(r.batch_id);
  });

  it('is idempotent: the same import twice creates nothing the second time', () => {
    const app = createFakeApp({ seedProjects: true });
    expect(importAnios({ data: weekly }, app.deps).status).toBe('applied');
    const after1 = app.counts();
    const second = prepareImport({ data: weekly }, app.deps);
    expect(second.ok && second.status).toBe('already_imported');
    expect(second.ok && second.preview.summary).toBe('Already imported; nothing to do');
    const r2 = importAnios({ data: weekly }, app.deps);
    expect(r2).toMatchObject({ status: 'already_imported' });
    expect(app.counts()).toEqual(after1);
  });

  it('detects a duplicate applied between preview and apply', () => {
    const app = createFakeApp({ seedProjects: true });
    const p1 = prepareImport({ data: weekly }, app.deps);
    const p2 = prepareImport({ data: weekly }, app.deps);
    if (!p1.ok || !p2.ok) throw new Error('prepare failed');
    expect(applyImport(p1.plan, app.deps).status).toBe('applied');
    expect(applyImport(p2.plan, app.deps).status).toBe('already_imported');
    expect(app.counts().tasks).toBe(7);
  });

  it('rolls everything back when a command fails mid-file', () => {
    const app = createFakeApp({
      seedProjects: true,
      failOn: (name, input) =>
        name === 'create_block' && input.kind === 'meeting' ? 'Overlaps a protected block' : undefined,
    });
    const before = app.counts();
    const r = importAnios({ data: weekly }, app.deps);
    expect(r.status).toBe('failed');
    if (r.status !== 'failed') return;
    expect(r.error).toMatchObject({
      index: 15,
      op: 'create_block',
      path: 'operations[15]',
      code: 'rule_violation',
    });
    expect(r.error.message).toContain('Overlaps a protected block');
    expect(app.calls.length).toBeGreaterThan(10); // earlier ops really ran
    expect(app.counts()).toEqual(before); // …and were rolled back, including the imports row
    expect((app.db.prepare('SELECT COUNT(*) n FROM change_log').get() as any).n).toBe(0);
    // a fixed file can then be imported under the same import_id
    const ok = createFakeApp({ seedProjects: true });
    expect(importAnios({ data: weekly }, ok.deps).status).toBe('applied');
  });

  it('rolls back when a command throws, and auto-created projects too', () => {
    const app = createFakeApp({ seedProjects: true });
    const deps = {
      ...app.deps,
      runCommand: (n: any, i: any, c: any) => {
        if (n === 'capture_text') throw new Error('disk full');
        return app.deps.runCommand(n, i, c);
      },
    };
    const r = importAnios(
      {
        data: file([
          { op: 'create_task', data: { title: 'A', project: 'Brand New' } },
          { op: 'capture_text', data: { text: 'hi' } },
        ]),
      },
      deps,
    );
    expect(r).toMatchObject({ status: 'failed', error: { index: 1, code: 'command_threw' } });
    expect(app.counts().projects).toBe(5);
    expect(app.counts().tasks).toBe(0);
  });

  it('creates missing projects once and links later ops to them', () => {
    const app = createFakeApp();
    const r = importAnios(
      {
        data: file([
          { op: 'create_project', data: { name: 'Career', area: 'career', color: '#E07A3F' } },
          { op: 'create_task', ref: 't1', data: { title: 'A', project: 'career' } },
          { op: 'create_task', data: { title: 'B', project: 'Freelance' } },
          {
            op: 'record_checkin',
            data: {
              period_start: '2026-12-14T09:00',
              period_end: '2026-12-14T10:00',
              label: 'A work',
              task_ref: 't1',
            },
          },
          {
            op: 'record_checkin',
            data: {
              period_start: '2026-12-14T10:00',
              period_end: '2026-12-14T10:15',
              label: 'Tea',
              response_kind: 'break',
            },
          },
        ]),
      },
      app.deps,
    );
    expect(r.status).toBe('applied');
    const rows = app.db.prepare('SELECT name, area FROM projects ORDER BY name').all();
    expect(rows).toEqual([
      { name: 'Career', area: 'career' },
      { name: 'Freelance', area: 'business' },
    ]);
    const acts = app.db
      .prepare(
        'SELECT a.label, a.is_work, p.name AS project FROM activity_intervals a LEFT JOIN projects p ON p.id = a.project_id ORDER BY a.start_at',
      )
      .all();
    expect(acts).toEqual([
      { label: 'A work', is_work: 1, project: 'Career' },
      { label: 'Tea', is_work: 0, project: null },
    ]);
  });

  it('day-log example resolves an existing goal by title after the weekly plan', () => {
    const app = createFakeApp({ seedProjects: true });
    const dayLog = readFileSync(
      new URL('../../../src/core/importexport/examples/day-log.anios.json', import.meta.url),
      'utf8',
    );
    expect(prepareImport({ data: dayLog }, app.deps)).toMatchObject({
      ok: false,
      errors: [{ path: 'operations[5].data.goal' }],
    });
    importAnios({ data: weekly }, app.deps);
    const r = importAnios({ data: dayLog }, app.deps);
    expect(r.status).toBe('applied');
    expect(
      (app.db.prepare(`SELECT current_value v FROM goals WHERE title LIKE 'Enrol%'`).get() as any).v,
    ).toBe(23);
    const work = app.db
      .prepare(
        `SELECT SUM((julianday(end_at) - julianday(start_at)) * 1440) m FROM activity_intervals WHERE is_work = 1`,
      )
      .get() as any;
    expect(Math.round(work.m)).toBe(60 + 60 + 180 + 75);
  });

  it('invalid files are rejected before anything runs', () => {
    const app = createFakeApp();
    const r = importAnios({ data: file([{ op: 'create_task', data: {} }]) }, app.deps);
    expect(r).toMatchObject({ status: 'invalid', errors: [{ path: 'operations[0].data.title' }] });
    expect(app.calls).toHaveLength(0);
  });
});
