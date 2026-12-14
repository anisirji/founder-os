import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, isNull } from 'drizzle-orm';
import { listMigrations, runMigrations } from '@core/db/migrate';
import { goalProgress, goals, tasks } from '@core/db/schema';
import { fail, newEnv, run, savedApplication, type TestEnv } from './helpers';

let env: TestEnv;
let appsGoal: string;
let interviewsGoal: string;
beforeEach(async () => {
  env = newEnv();
  appsGoal = (
    await run(env, 'create_goal', {
      title: 'Job applications',
      kind: 'numeric',
      targetValue: 200,
      unit: 'applications',
    })
  ).id;
  interviewsGoal = (
    await run(env, 'create_goal', {
      title: 'Interviews',
      kind: 'numeric',
      targetValue: 20,
      unit: 'interviews',
    })
  ).id;
});
afterEach(() => env.close());

const value = (id: string) => env.db.select().from(goals).where(eq(goals.id, id)).get()!.currentValue;
const progressFor = (ref: string) =>
  env.db
    .select()
    .from(goalProgress)
    .where(and(eq(goalProgress.evidenceRef, ref), isNull(goalProgress.deletedAt)))
    .all();

describe('applications on the new model', () => {
  it('a saved application logs nothing until it reaches applied; then +1 once', async () => {
    const { applicationId } = await savedApplication(env, {}, 'mcp');
    expect(value(appsGoal)).toBe(0);
    await run(
      env,
      'update_job_application',
      {
        id: applicationId,
        stage: 'preparing',
        nextAction: 'Tailor résumé',
        nextActionDueAt: '2026-12-15T06:00:00Z',
      },
      'mcp',
    );
    expect(value(appsGoal)).toBe(0);
    // the AI needs evidence to mark something submitted
    const e = await fail(env, 'update_job_application', { id: applicationId, stage: 'applied' }, 'mcp');
    expect(e.field).toBe('addEvidence');
    const up = await run(
      env,
      'update_job_application',
      {
        id: applicationId,
        stage: 'applied',
        addEvidence: [{ kind: 'email', ref: 'gmail:msg-1', note: 'Thanks for applying' }],
      },
      'mcp',
    );
    expect(up).toMatchObject({
      stage: 'applied',
      submissionStatus: 'submitted',
      progressLogged: 1,
      appliedAt: '2026-12-14',
    });
    expect(up.lastEvent).toContain('preparing → applied');
    expect(value(appsGoal)).toBe(1);
    await run(env, 'update_job_application', { id: applicationId, stage: 'interview' }, 'mcp');
    await run(env, 'update_job_application', { id: applicationId, stage: 'offer' }, 'mcp');
    expect(value(interviewsGoal)).toBe(1);
    expect(value(appsGoal)).toBe(1);
    expect(progressFor(applicationId)).toHaveLength(2);
  });

  it('legacy create (Goals tracker) still logs applied at once, with a follow-up task, and the opportunity is created', async () => {
    const row = await run(env, 'create_job_application', {
      company: 'Acme',
      role: 'SDE',
      followUpAt: '2026-12-17',
    });
    expect(row).toMatchObject({ stage: 'applied', submissionStatus: 'submitted', progressLogged: 1 });
    expect(row.opportunityId).toBeTruthy();
    expect(row.evidence[0].kind).toBe('manual_entry');
    const task = env.db.select().from(tasks).where(eq(tasks.id, row.followUpTaskId)).get();
    expect(task?.title).toBe('Follow up: Acme — SDE');
    const full = await run(env, 'get_job_application', { id: row.id });
    expect(full.opportunity).toMatchObject({ company: 'Acme', status: 'applied' });
    expect(full.activity.map((a: { action: string }) => a.action)).toContain('application_created');
    await run(env, 'update_job_application', { id: row.id, stage: 'rejected' });
    expect(env.db.select().from(tasks).where(eq(tasks.id, row.followUpTaskId)).get()?.status).toBe('dropped');
    expect((await run(env, 'get_job_application', { id: row.id })).opportunity.status).toBe('closed');
  });

  it('one application per opportunity; validation; list filters', async () => {
    const { opportunityId, applicationId } = await savedApplication(env);
    expect((await fail(env, 'create_job_application', { opportunityId })).code).toBe('conflict');
    expect((await fail(env, 'create_job_application', { role: 'x' })).field).toBe('company');
    expect((await fail(env, 'create_job_application', { opportunityId: 'nope' })).code).toBe('not_found');
    await run(env, 'update_job_application', {
      id: applicationId,
      nextAction: 'Answer screening Qs',
      nextActionDueAt: '2026-12-14T10:00:00Z',
    });
    const b = await run(env, 'create_job_application', { company: 'Beta', role: 'PM', stage: 'rejected' });
    expect((await run(env, 'list_job_applications', {})).map((r: { id: string }) => r.id)).toEqual([
      applicationId,
    ]);
    expect(await run(env, 'list_job_applications', { stage: 'pre_submit' })).toHaveLength(1);
    expect(
      await run(env, 'list_job_applications', { stage: 'all', submissionStatus: 'submitted' }),
    ).toHaveLength(1);
    expect(
      await run(env, 'list_job_applications', { stage: 'all', dueBefore: '2026-12-14T12:00:00Z' }),
    ).toHaveLength(1);
    expect((await run(env, 'list_job_applications', { stage: 'all', sort: 'next_action' }))[0].id).toBe(
      applicationId,
    );
    expect((await run(env, 'list_job_applications', { stage: 'rejected' }))[0].id).toBe(b.id);
  });

  it('delete removes progress; the opportunity stays saved', async () => {
    const row = await run(env, 'create_job_application', { company: 'Acme', role: 'SDE' });
    await run(env, 'delete_job_application', { id: row.id });
    expect(value(appsGoal)).toBe(0);
    expect(await run(env, 'list_job_opportunities', {})).toHaveLength(1);
    expect((await fail(env, 'delete_job_application', { id: row.id }, 'ai')).code).toBe(
      'confirmation_required',
    );
  });
});

describe('migration of Goals job tracker rows', () => {
  it('every old row gets an opportunity, keeps its id/progress/follow-up and counts as submitted', () => {
    const all = listMigrations();
    const before = all.filter((m) => m.name < '202612170100');
    const sqlite = new Database(':memory:');
    sqlite.pragma('foreign_keys = ON');
    runMigrations(sqlite, before);
    const ins = sqlite.prepare(
      `INSERT INTO job_applications (id, created_at, updated_at, deleted_at, company, role, link, applied_at, stage, follow_up_at, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    ins.run(
      '01JOLDAPP0000000000000001',
      '2026-12-10T05:00:00.000Z',
      '2026-12-11T05:00:00.000Z',
      null,
      'Acme',
      'SDE',
      'https://acme.com/jobs/1',
      '2026-12-10',
      'interview',
      null,
      'n',
    );
    ins.run(
      '01JOLDAPP0000000000000002',
      '2026-12-12T05:00:00.000Z',
      '2026-12-12T05:00:00.000Z',
      null,
      'Beta',
      'PM',
      null,
      '2026-12-12',
      'rejected',
      null,
      null,
    );
    ins.run(
      '01JOLDAPP0000000000000003',
      '2026-12-12T06:00:00.000Z',
      '2026-12-13T06:00:00.000Z',
      '2026-12-13T06:00:00.000Z',
      'Gone',
      'X',
      '',
      null,
      'applied',
      null,
      null,
    );
    runMigrations(sqlite, all);
    const apps = sqlite.prepare('SELECT * FROM job_applications ORDER BY id').all() as Record<
      string,
      unknown
    >[];
    const opps = sqlite.prepare('SELECT * FROM job_opportunities').all() as Record<string, unknown>[];
    expect(opps).toHaveLength(3);
    for (const a of apps) {
      const o = opps.find((x) => x.id === a.opportunity_id)!;
      expect(o).toBeTruthy();
      expect(o.company).toBe(a.company);
      expect(o.role).toBe(a.role);
      expect(o.deleted_at).toBe(a.deleted_at);
      expect(a.submission_status).toBe('submitted');
      expect(JSON.parse(a.evidence as string)[0].kind).toBe('user_instruction');
      expect(String(o.id).slice(0, 10)).toBe(String(a.id).slice(0, 10));
    }
    expect(JSON.parse(opps.find((o) => o.company === 'Acme')!.links as string)).toEqual([
      { url: 'https://acme.com/jobs/1', board: null, addedAt: '2026-12-10T05:00:00.000Z' },
    ]);
    expect(JSON.parse(opps.find((o) => o.company === 'Gone')!.links as string)).toEqual([]);
    expect(opps.find((o) => o.company === 'Beta')!.status).toBe('closed');
    expect(apps[0]).toMatchObject({
      stage: 'interview',
      last_event: 'Logged in the Goals job tracker (stage: interview)',
    });
    expect(
      sqlite.prepare("SELECT name FROM sqlite_temp_master WHERE name = '_job_tracker_map'").all(),
    ).toEqual([]);
    sqlite.close();
  });
});
