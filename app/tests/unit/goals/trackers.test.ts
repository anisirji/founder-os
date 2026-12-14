import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, isNull } from 'drizzle-orm';
import { goalProgress, goals, jobApplications, tasks } from '@core/db/schema';
import { createTestEnv, expectOk, fail, MONDAY_0900_IST, projectId, undo, type TestEnv } from './helpers';

let env: TestEnv;
let g: { apps: string; interviews: string; job: string; appsInd: string; side: string };

beforeEach(async () => {
  env = createTestEnv({ now: MONDAY_0900_IST });
  const career = projectId(env, 'Career');
  // Same shape as the owner's seed plan (worktree/seed/owner-plan.anios.json).
  const apps = expectOk(
    await env.bus.run('create_goal', {
      title: 'Job applications',
      projectId: career,
      kind: 'numeric',
      targetValue: 200,
      unit: 'applications',
    }),
  );
  const interviews = expectOk(
    await env.bus.run('create_goal', {
      title: 'Interviews attended',
      projectId: career,
      kind: 'numeric',
      targetValue: 20,
      unit: 'interviews',
    }),
  );
  const job = expectOk(
    await env.bus.run('create_goal', {
      title: 'Secure a new job',
      projectId: career,
      indicators: [
        { name: 'Applications', weeklyTarget: 50 },
        { name: 'Follow-ups', weeklyTarget: 8 },
      ],
    }),
  );
  const side = expectOk(
    await env.bus.run('create_goal', {
      title: 'Enrol 60 Side project students',
      projectId: projectId(env, 'Side project'),
      kind: 'numeric',
      targetValue: 60,
      unit: 'students',
    }),
  );
  g = {
    apps: apps.id,
    interviews: interviews.id,
    job: job.id,
    appsInd: job.indicators[0]!.id,
    side: side.id,
  };
});
afterEach(() => env.close());

const value = (id: string) => env.db.select().from(goals).where(eq(goals.id, id)).get()!.currentValue;
const progressFor = (ref: string) =>
  env.db
    .select()
    .from(goalProgress)
    .where(and(eq(goalProgress.evidenceRef, ref), isNull(goalProgress.deletedAt)))
    .all();
const task = (id: string | null) => env.db.select().from(tasks).where(eq(tasks.id, id!)).get();

describe('job tracker', () => {
  it('a new application logs +1 to the applications goal and indicator', async () => {
    const row = expectOk(
      await env.bus.run('create_job_application', {
        company: 'Acme',
        role: 'Backend engineer',
        link: 'https://x',
      }),
    );
    expect(row).toMatchObject({ stage: 'applied', appliedAt: '2026-12-14', progressLogged: 2 });
    expect(value(g.apps)).toBe(1);
    const cards = expectOk(await env.bus.run('list_goals', {}));
    expect(cards.find((c) => c.id === g.job)!.indicators[0]).toMatchObject({
      name: 'Applications',
      thisWeek: 1,
    });
    expect(
      progressFor(row.id)
        .map((p) => p.indicatorId)
        .sort(),
    ).toEqual([g.appsInd, null].sort());
  });

  it('reaching interview logs one interview, never twice', async () => {
    const row = expectOk(await env.bus.run('create_job_application', { company: 'Acme', role: 'SDE' }));
    const up = expectOk(await env.bus.run('update_job_application', { id: row.id, stage: 'interview' }));
    expect(up.progressLogged).toBe(1);
    expect(value(g.interviews)).toBe(1);
    expectOk(await env.bus.run('update_job_application', { id: row.id, stage: 'screen' }));
    expectOk(await env.bus.run('update_job_application', { id: row.id, stage: 'offer' }));
    expect(value(g.interviews)).toBe(1);
    // creating directly at interview counts both
    const direct = expectOk(
      await env.bus.run('create_job_application', { company: 'B', role: 'R', stage: 'interview' }),
    );
    expect(direct.progressLogged).toBe(3);
    expect(value(g.interviews)).toBe(2);
  });

  it('undo of a stage change reverts the interview progress too', async () => {
    const row = expectOk(await env.bus.run('create_job_application', { company: 'Acme', role: 'SDE' }));
    expectOk(await env.bus.run('update_job_application', { id: row.id, stage: 'interview' }));
    await undo(env);
    expect(value(g.interviews)).toBe(0);
    expect(env.db.select().from(jobApplications).where(eq(jobApplications.id, row.id)).get()?.stage).toBe(
      'applied',
    );
  });

  it('a follow-up date creates a task at 10:00 local; changing it moves the task; rejected drops it', async () => {
    const row = expectOk(
      await env.bus.run('create_job_application', { company: 'Acme', role: 'SDE', followUpAt: '2026-12-17' }),
    );
    expect(row.followUpAt).toBe('2026-12-17T04:30:00.000Z');
    const t = task(row.followUpTaskId)!;
    expect(t).toMatchObject({
      title: 'Follow up: Acme — SDE',
      dueAt: '2026-12-17T04:30:00.000Z',
      status: 'todo',
      projectId: projectId(env, 'Career'),
    });
    const moved = expectOk(
      await env.bus.run('update_job_application', { id: row.id, followUpAt: '2026-12-18T12:00:00.000Z' }),
    );
    expect(moved.followUpTaskId).toBe(t.id);
    expect(task(t.id)?.dueAt).toBe('2026-12-18T12:00:00.000Z');
    expectOk(await env.bus.run('update_job_application', { id: row.id, stage: 'rejected' }));
    expect(task(t.id)?.status).toBe('dropped');
  });

  it('a done follow-up plus a new date creates a fresh follow-up task', async () => {
    const row = expectOk(
      await env.bus.run('create_job_application', { company: 'Acme', role: 'SDE', followUpAt: '2026-12-15' }),
    );
    expectOk(await env.bus.run('complete_task', { id: row.followUpTaskId! }));
    const next = expectOk(
      await env.bus.run('update_job_application', { id: row.id, followUpAt: '2026-12-20' }),
    );
    expect(next.followUpTaskId).not.toBe(row.followUpTaskId);
    expect(task(next.followUpTaskId)?.status).toBe('todo');
  });

  it('clearing the follow-up drops the open task', async () => {
    const row = expectOk(
      await env.bus.run('create_job_application', { company: 'Acme', role: 'SDE', followUpAt: '2026-12-15' }),
    );
    expectOk(await env.bus.run('update_job_application', { id: row.id, followUpAt: null }));
    expect(task(row.followUpTaskId)?.status).toBe('dropped');
  });

  it('undo of a create removes the row, its progress and its follow-up task in one step', async () => {
    const row = expectOk(
      await env.bus.run('create_job_application', { company: 'Acme', role: 'SDE', followUpAt: '2026-12-15' }),
    );
    await undo(env);
    expect(env.db.select().from(jobApplications).all()).toHaveLength(0);
    expect(task(row.followUpTaskId)).toBeUndefined();
    expect(progressFor(row.id)).toHaveLength(0);
    expect(value(g.apps)).toBe(0);
  });

  it('delete removes its progress and drops its follow-up', async () => {
    const row = expectOk(
      await env.bus.run('create_job_application', { company: 'Acme', role: 'SDE', followUpAt: '2026-12-15' }),
    );
    expectOk(await env.bus.run('delete_job_application', { id: row.id }));
    expect(value(g.apps)).toBe(0);
    expect(progressFor(row.id)).toHaveLength(0);
    expect(task(row.followUpTaskId)?.status).toBe('dropped');
    expect(expectOk(await env.bus.run('list_job_applications', { stage: 'all' }))).toHaveLength(0);
    await undo(env);
    expect(value(g.apps)).toBe(1);
  });

  it('an explicit indicator replaces the name match; paused goals are not fed', async () => {
    const other = expectOk(
      await env.bus.run('create_goal', { title: 'Other', indicators: [{ name: 'Sent', weeklyTarget: 5 }] }),
    );
    expectOk(await env.bus.run('set_goal_status', { id: g.apps, status: 'paused' }));
    const row = expectOk(
      await env.bus.run('create_job_application', {
        company: 'A',
        role: 'B',
        goalIndicatorId: other.indicators[0]!.id,
      }),
    );
    expect(progressFor(row.id).map((p) => p.indicatorId)).toEqual([other.indicators[0]!.id]);
  });

  it('respects trackers.auto_log = false', async () => {
    expectOk(await env.bus.run('set_preference', { key: 'trackers.auto_log', value: false }));
    const row = expectOk(await env.bus.run('create_job_application', { company: 'A', role: 'B' }));
    expect(row.progressLogged).toBe(0);
    expect(value(g.apps)).toBe(0);
  });

  it('validates input and lists by stage and search', async () => {
    expect((await fail(env, 'create_job_application', { company: '', role: 'x' })).field).toBe('company');
    expect(
      (await fail(env, 'create_job_application', { company: 'x', role: 'y', stage: 'ghosted' })).field,
    ).toBe('stage');
    expect(
      (await fail(env, 'create_job_application', { company: 'x', role: 'y', followUpAt: 'soon' })).field,
    ).toBe('followUpAt');
    expect((await fail(env, 'update_job_application', { id: 'nope', stage: 'offer' })).code).toBe(
      'not_found',
    );
    const a = expectOk(await env.bus.run('create_job_application', { company: 'Acme', role: 'SDE' }));
    const b = expectOk(
      await env.bus.run('create_job_application', { company: 'Beta', role: 'PM', stage: 'rejected' }),
    );
    expect(expectOk(await env.bus.run('list_job_applications', {})).map((r) => r.id)).toEqual([a.id]);
    expect(
      expectOk(await env.bus.run('list_job_applications', { stage: 'rejected' })).map((r) => r.id),
    ).toEqual([b.id]);
    expect(expectOk(await env.bus.run('list_job_applications', { stage: 'all', search: 'pm' }))).toHaveLength(
      1,
    );
  });
});

describe('lead tracker', () => {
  it('enrolment logs +1 to the students goal once; follow-up task under Side project', async () => {
    const lead = expectOk(
      await env.bus.run('create_lead', {
        name: 'Riverside College',
        kind: 'college',
        workshopInterest: true,
        followUpAt: '2026-12-15',
      }),
    );
    expect(lead).toMatchObject({ status: 'new', progressLogged: 0 });
    expect(task(lead.followUpTaskId)).toMatchObject({
      title: 'Follow up with lead: Riverside College',
      projectId: projectId(env, 'Side project'),
    });
    const enrolled = expectOk(await env.bus.run('update_lead', { id: lead.id, status: 'enrolled' }));
    expect(enrolled.progressLogged).toBe(1);
    expect(value(g.side)).toBe(1);
    expect(task(lead.followUpTaskId)?.status).toBe('dropped');
    expectOk(await env.bus.run('update_lead', { id: lead.id, status: 'interested' }));
    expectOk(await env.bus.run('update_lead', { id: lead.id, status: 'enrolled' }));
    expect(value(g.side)).toBe(1);
    await undo(env);
    await undo(env);
    await undo(env);
    expect(value(g.side)).toBe(0);
  });

  it('create at enrolled counts; delete removes progress; lists filter', async () => {
    const a = expectOk(await env.bus.run('create_lead', { name: 'A', kind: 'school', status: 'enrolled' }));
    expect(value(g.side)).toBe(1);
    const b = expectOk(
      await env.bus.run('create_lead', { name: 'B', kind: 'professional', contact: 'b@x.in' }),
    );
    expect(expectOk(await env.bus.run('list_leads', {})).map((l) => l.id)).toEqual([b.id]);
    expect(
      expectOk(await env.bus.run('list_leads', { status: 'all', kind: 'school' })).map((l) => l.id),
    ).toEqual([a.id]);
    expectOk(await env.bus.run('delete_lead', { id: a.id }));
    expect(value(g.side)).toBe(0);
    expect((await fail(env, 'create_lead', { name: 'C', kind: 'company' })).field).toBe('kind');
  });
});
