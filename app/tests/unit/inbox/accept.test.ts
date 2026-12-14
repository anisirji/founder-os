import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { changeLog, extractions, goalProgress, goals, inboxItems, planBlocks, tasks } from '@core/db/schema';
import { expectOk } from '../../helpers/db';
import { PNG } from '../capture/fixtures';
import { inboxEnv, type InboxEnv } from './helpers';

let env: InboxEnv;
beforeEach(() => {
  env = inboxEnv();
});
afterEach(() => env.cleanup());

/** Other domains' commands (stubs on this branch) are not in the typed CommandMap. */
const runAny = (name: string, input: unknown) =>
  env.bus.runRaw(name, input) as Promise<
    { ok: true; data: { id: string } } | { ok: false; error: { code: string; message: string } }
  >;
const item = (id: string) => env.db.select().from(inboxItems).where(eq(inboxItems.id, id)).get()!;
const card = (id: string) => env.db.select().from(extractions).where(eq(extractions.id, id)).get()!;

async function seed(
  items: { type: 'task' | 'goal' | 'event' | 'update'; title: string; payload?: Record<string, unknown> }[],
) {
  const { id } = expectOk(await env.bus.run('capture_text', { text: 'dump' }));
  expectOk(await env.bus.run('inbox_set_status', { id, status: 'ready' }, { actor: 'system' }));
  const saved = expectOk(
    await env.bus.run(
      'inbox_save_extractions',
      { inboxItemId: id, items: items.map((i) => ({ ...i, payload: i.payload ?? {} })) },
      { actor: 'system' },
    ),
  );
  return { itemId: id, ids: saved.created };
}

describe('accept_extraction', () => {
  it('task → create_task with sourceInboxId; card accepted; item done; one undo reverts everything', async () => {
    const { itemId, ids } = await seed([{ type: 'task', title: 'Fix login', payload: { estimateMin: 90 } }]);
    const out = expectOk(await env.bus.run('accept_extraction', { id: ids[0]! }));
    expect(out).toMatchObject({ status: 'accepted', command: 'create_task' });
    const task = env.db.select().from(tasks).where(eq(tasks.id, out.createdEntityId!)).get()!;
    expect(task).toMatchObject({ title: 'Fix login', estimateMin: 90, sourceInboxId: itemId });
    expect(card(ids[0]!)).toMatchObject({ status: 'accepted', createdEntityId: task.id });
    expect(item(itemId).status).toBe('done');

    expectOk(await env.bus.run('undo', {}));
    expect(card(ids[0]!).status).toBe('proposed');
    expect(item(itemId).status).toBe('ready');
    expect(
      env.db
        .select()
        .from(tasks)
        .all()
        .filter((t) => !t.deletedAt),
    ).toHaveLength(0);
  });

  it('edits change fields before creating', async () => {
    const projects = expectOk(await env.bus.run('list_projects', {}));
    const { ids } = await seed([{ type: 'task', title: 'Fix login', payload: { estimateMin: 90 } }]);
    const out = expectOk(
      await env.bus.run('accept_extraction', {
        id: ids[0]!,
        edits: { title: 'Fix Learning driver login', projectId: projects[0]!.id, estimateMin: null },
      }),
    );
    const task = env.db.select().from(tasks).where(eq(tasks.id, out.createdEntityId!)).get()!;
    expect(task).toMatchObject({ title: 'Fix Learning driver login', projectId: projects[0]!.id });
    expect(task.estimateMin).toBeNull();
    expect(card(ids[0]!).payload).toMatchObject({ title: 'Fix Learning driver login' });
  });

  it('goal → create_goal; event → create_block (30 min default end); update → log_goal_progress', async () => {
    const goal = expectOk(
      await runAny('create_goal', { title: '60 students', kind: 'numeric', targetValue: 60 }),
    );
    const { itemId, ids } = await seed([
      { type: 'goal', title: 'Land a job by March', payload: { kind: 'binary', deadline: '2027-03-31' } },
      {
        type: 'event',
        title: 'Call with Priya',
        payload: { startAt: '2026-12-15T05:30:00.000Z', kind: 'meeting' },
      },
      {
        type: 'update',
        title: '60 students',
        payload: { targetType: 'goal', kind: 'progress', valueDelta: 3 },
      },
    ]);
    for (const id of ids) expectOk(await env.bus.run('accept_extraction', { id }));
    expect(
      env.db
        .select()
        .from(goals)
        .all()
        .map((g) => g.title),
    ).toContain('Land a job by March');
    const block = env.db.select().from(planBlocks).get()!;
    expect(block).toMatchObject({
      kind: 'meeting',
      startAt: '2026-12-15T05:30:00.000Z',
      endAt: '2026-12-15T06:00:00.000Z',
    });
    const progress = env.db.select().from(goalProgress).get()!;
    expect(progress).toMatchObject({
      goalId: goal.id,
      valueDelta: 3,
      evidenceRef: itemId,
      date: '2026-12-14',
    });
  });

  it('goal "note" update logs a zero-delta progress entry with the note (log_goal_progress contract)', async () => {
    const goal = expectOk(await runAny('create_goal', { title: 'Land a job', kind: 'binary' }));
    const { ids } = await seed([
      {
        type: 'update',
        title: 'Land a job',
        payload: { targetType: 'goal', kind: 'note', note: 'Recruiter call went well' },
      },
    ]);
    expectOk(await env.bus.run('accept_extraction', { id: ids[0]! }));
    expect(env.db.select().from(goalProgress).get()).toMatchObject({
      goalId: goal.id,
      valueDelta: 0,
      note: 'Recruiter call went well',
    });
  });

  it('update with no matching goal or task cannot be accepted until a target is picked', async () => {
    const { ids } = await seed([
      { type: 'update', title: 'Unknown goal', payload: { targetType: 'goal', kind: 'progress' } },
    ]);
    const res = await env.bus.run('accept_extraction', { id: ids[0]! });
    expect(res.ok ? null : res.error).toMatchObject({ code: 'validation_error', field: 'targetId' });
    expect(card(ids[0]!).status).toBe('proposed');
  });

  it('task "done" update completes the task', async () => {
    const t = expectOk(await runAny('create_task', { title: 'Send invoice' }));
    const { ids } = await seed([
      { type: 'update', title: 'send invoice', payload: { targetType: 'task', kind: 'done' } },
    ]);
    const out = expectOk(await env.bus.run('accept_extraction', { id: ids[0]! }));
    expect(out).toMatchObject({ command: 'complete_task', createdEntityId: t.id });
  });

  it('accepting twice is a conflict; unknown id is not_found', async () => {
    const { ids } = await seed([{ type: 'task', title: 'A' }]);
    expectOk(await env.bus.run('accept_extraction', { id: ids[0]! }));
    const again = await env.bus.run('accept_extraction', { id: ids[0]! });
    expect(again.ok ? null : again.error.code).toBe('conflict');
    const missing = await env.bus.run('accept_extraction', { id: 'nope' });
    expect(missing.ok ? null : missing.error.code).toBe('not_found');
  });

  it('the UNIQUE fingerprint index rejects a duplicate fingerprint', async () => {
    const { ids } = await seed([{ type: 'task', title: 'A' }]);
    const fp = card(ids[0]!).fingerprint;
    expect(() =>
      env.db
        .insert(extractions)
        .values({ ...card(ids[0]!), id: '01JZZZZZZZZZZZZZZZZZZZZZZZ', fingerprint: fp })
        .run(),
    ).toThrow(/UNIQUE/);
  });

  it('AI-actor accepts are tagged ai in change_log', async () => {
    const { ids } = await seed([{ type: 'task', title: 'A' }]);
    const res = await env.bus.run('accept_extraction', { id: ids[0]! }, { actor: 'ai' });
    expect(res.ok).toBe(true);
    const rows = env.db.select().from(changeLog).where(eq(changeLog.command, 'accept_extraction')).all();
    expect(new Set(rows.map((r) => r.actor))).toEqual(new Set(['ai']));
  });
});

describe('reject / accept all / dismiss', () => {
  it('reject creates nothing and closes the item when nothing is left', async () => {
    const { itemId, ids } = await seed([{ type: 'task', title: 'A' }]);
    expectOk(await env.bus.run('reject_extraction', { id: ids[0]! }));
    expect(card(ids[0]!).status).toBe('rejected');
    expect(env.db.select().from(tasks).all()).toHaveLength(0);
    expect(item(itemId).status).toBe('done');
    const again = await env.bus.run('reject_extraction', { id: ids[0]! });
    expect(again.ok ? null : again.error.code).toBe('conflict');
  });

  it('accept all accepts every acceptable card in one batch and reports skipped ones', async () => {
    const { itemId, ids } = await seed([
      { type: 'task', title: 'A' },
      { type: 'task', title: 'B' },
      { type: 'update', title: 'No such goal', payload: { targetType: 'goal', kind: 'progress' } },
    ]);
    const out = expectOk(await env.bus.run('accept_all_extractions', { inboxItemId: itemId }));
    expect(out.accepted.map((a) => a.id)).toEqual([ids[0], ids[1]]);
    expect(out.skipped).toEqual([{ id: ids[2], reason: expect.stringMatching(/Pick the goal/) }]);
    const batches = new Set(
      env.db
        .select()
        .from(changeLog)
        .where(eq(changeLog.command, 'accept_all_extractions'))
        .all()
        .map((r) => r.batchId),
    );
    expect(batches.size).toBe(1);
    expect(item(itemId).status).toBe('ready'); // one card still proposed
    expectOk(await env.bus.run('undo', {}));
    expect(
      env.db
        .select()
        .from(tasks)
        .all()
        .filter((t) => !t.deletedAt),
    ).toHaveLength(0);
  });

  it('dismiss rejects the open cards and marks the item done', async () => {
    const { itemId } = await seed([{ type: 'task', title: 'A' }]);
    const out = expectOk(await env.bus.run('dismiss_inbox_item', { id: itemId }));
    expect(out.rejected).toBe(1);
    expect(item(itemId).status).toBe('done');
  });
});

describe('process_inbox_item / list / get', () => {
  it('queues a manual job, marks processing, and refuses done items', async () => {
    const { id } = expectOk(await env.bus.run('capture_text', { text: 'x' }));
    const out = expectOk(await env.bus.run('process_inbox_item', { id }));
    expect(out.jobId).toBeTruthy();
    expect(item(id).status).toBe('processing');
    expectOk(await env.bus.run('dismiss_inbox_item', { id }));
    const res = await env.bus.run('process_inbox_item', { id });
    expect(res.ok ? null : res.error.code).toBe('conflict');
    const missing = await env.bus.run('process_inbox_item', { id: 'x' });
    expect(missing.ok ? null : missing.error.code).toBe('not_found');
  });

  it('lists open items with card counts and returns one item with its cards and attachment bytes', async () => {
    const { itemId } = await seed([
      { type: 'task', title: 'A' },
      { type: 'goal', title: 'G' },
    ]);
    const img = expectOk(await env.bus.run('capture_image', { data: PNG }));
    const list = expectOk(await env.bus.run('list_inbox', {}));
    expect(list.map((i) => i.id)).toEqual([img.id, itemId]);
    expect(list[1]).toMatchObject({ proposedCount: 2, extractionCount: 2 });
    const got = expectOk(await env.bus.run('get_inbox_item', { id: itemId }));
    expect(got.extractions.map((x) => x.type)).toEqual(['task', 'goal']);
    const att = expectOk(await env.bus.run('get_inbox_attachment', { id: img.id }));
    expect(att.mime).toBe('image/png');
    expect(att.data).toEqual(new Uint8Array(PNG));
    const none = await env.bus.run('get_inbox_attachment', { id: itemId });
    expect(none.ok ? null : none.error.code).toBe('not_found');
    expectOk(await env.bus.run('dismiss_inbox_item', { id: itemId }));
    expect(expectOk(await env.bus.run('list_inbox', {})).map((i) => i.id)).toEqual([img.id]);
    expect(expectOk(await env.bus.run('list_inbox', { filter: 'all' }))).toHaveLength(2);
  });
});
