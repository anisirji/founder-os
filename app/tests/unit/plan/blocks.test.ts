import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { activityIntervals, checkins } from '@core/db/schema';
import { createTestEnv, expectOk, type TestEnv } from '../../helpers/db';
import {
  allBlocks,
  blockById,
  changeCount,
  currentBlocks,
  insertTask,
  ist,
  projectId,
  revisions,
} from './helpers';

const D = '2026-12-14'; // Monday

let env: TestEnv;
beforeEach(() => {
  env = createTestEnv({ now: new Date(ist(D, '08:00')) });
});
afterEach(() => env.close());

const create = (
  input: Record<string, unknown>,
  actor: 'user' | 'ai' | 'mcp' | 'import' | 'system' = 'user',
) => env.bus.runRaw('create_block', input, { actor });

describe('create_block', () => {
  it('creates a block in a plan revision for the local date', async () => {
    const career = projectId(env, 'Career');
    const res = await env.bus.run('create_block', {
      title: 'Job hunt',
      projectId: career,
      startAt: ist(D, '09:00'),
      endAt: ist(D, '12:00'),
    });
    const b = expectOk(res);
    expect(b).toMatchObject({
      title: 'Job hunt',
      projectName: 'Career',
      kind: 'flexible',
      protected: false,
      localDate: D,
      localStart: '09:00',
      localEnd: '12:00',
      supersededBy: null,
    });
    const revs = revisions(env);
    expect(revs).toHaveLength(1);
    expect(revs[0]).toMatchObject({ date: D, actor: 'user', id: b.revisionId });
    expect(res.ok && res.undoToken).toBeTruthy();
  });

  it('takes the title and project from a linked task', async () => {
    const taskId = insertTask(env, 'Fix Learning login', 'Learning');
    const b = expectOk(
      await env.bus.run('create_block', { taskId, startAt: ist(D, '14:00'), endAt: ist(D, '15:00') }),
    );
    expect(b).toMatchObject({ title: 'Fix Learning login', taskId, projectName: 'Learning' });
  });

  it('rejects invalid input: end before start, missing title, bad project, bad timestamp', async () => {
    const r1 = await create({ title: 'x', startAt: ist(D, '10:00'), endAt: ist(D, '09:00') });
    expect(r1.ok || r1.error.code).toBe('validation_error');
    const r2 = await create({ startAt: ist(D, '10:00'), endAt: ist(D, '11:00') });
    expect(r2.ok || r2.error.code).toBe('validation_error');
    const r3 = await create({
      title: 'x',
      projectId: 'nope',
      startAt: ist(D, '10:00'),
      endAt: ist(D, '11:00'),
    });
    expect(r3.ok || r3.error.code).toBe('invalid_reference');
    const r4 = await create({ title: 'x', startAt: 'tomorrow', endAt: ist(D, '11:00') });
    expect(r4.ok || r4.error.code).toBe('validation_error');
    expect(allBlocks(env)).toHaveLength(0);
    expect(revisions(env)).toHaveLength(0);
  });

  it('rejects overlaps for every actor (S2-06, S3-28) but allows touching ends', async () => {
    expectOk(await create({ title: 'A', startAt: ist(D, '09:00'), endAt: ist(D, '10:00') }));
    for (const actor of ['user', 'ai', 'mcp', 'import'] as const) {
      const r = await create({ title: 'B', startAt: ist(D, '09:30'), endAt: ist(D, '10:30') }, actor);
      expect(r.ok || r.error.code).toBe('overlap');
    }
    expectOk(await create({ title: 'C', startAt: ist(D, '10:00'), endAt: ist(D, '11:00') }, 'ai'));
    expect(currentBlocks(env)).toHaveLength(2);
  });

  it('lets calendar sync (system) place a Google meeting over a local block, but not the AI', async () => {
    expectOk(await create({ title: 'Local', startAt: ist(D, '09:00'), endAt: ist(D, '12:00') }));
    const meeting = {
      title: 'Interview',
      startAt: ist(D, '10:00'),
      endAt: ist(D, '11:00'),
      kind: 'meeting',
      protected: true,
      calendarSource: 'google',
      externalEventId: 'evt1',
    };
    const ai = await create(meeting, 'ai');
    expect(ai.ok || ai.error.code).toBe('validation_error');
    const b = expectOk(await create(meeting, 'system')) as { calendarSource: string };
    expect(b.calendarSource).toBe('google');
  });

  it('is undoable: block and revision disappear', async () => {
    expectOk(await create({ title: 'A', startAt: ist(D, '09:00'), endAt: ist(D, '10:00') }));
    expectOk(await env.bus.run('undo', {}));
    expect(allBlocks(env)).toHaveLength(0);
    expect(revisions(env)).toHaveLength(0);
  });
});

describe('move_block / update_block (versioned, originals kept)', () => {
  it('writes a new row in a new revision and supersedes the old one (S2-07)', async () => {
    const a = expectOk(
      await env.bus.run('create_block', { title: 'A', startAt: ist(D, '09:00'), endAt: ist(D, '10:00') }),
    );
    const moved = expectOk(
      await env.bus.run('move_block', { id: a.id, startAt: ist(D, '11:00'), endAt: ist(D, '12:30') }),
    );
    expect(moved.id).not.toBe(a.id);
    expect(moved.previousId).toBe(a.id);
    expect(moved).toMatchObject({ localStart: '11:00', localEnd: '12:30', title: 'A' });
    expect(moved.revisionId).not.toBe(a.revisionId);
    const old = blockById(env, a.id)!;
    expect(old.supersededBy).toBe(moved.id);
    expect(old.deletedAt).toBeNull();
    expect(old.startAt).toBe(ist(D, '09:00'));
    expect(allBlocks(env)).toHaveLength(2);
    expect(currentBlocks(env).map((b) => b.id)).toEqual([moved.id]);
  });

  it('undo restores the original exactly', async () => {
    const a = expectOk(
      await env.bus.run('create_block', { title: 'A', startAt: ist(D, '09:00'), endAt: ist(D, '10:00') }),
    );
    const before = allBlocks(env);
    const revsBefore = revisions(env);
    expectOk(await env.bus.run('move_block', { id: a.id, startAt: ist(D, '11:00'), endAt: ist(D, '12:00') }));
    expectOk(await env.bus.run('undo', {}));
    expect(allBlocks(env)).toEqual(before);
    expect(revisions(env)).toEqual(revsBefore);
  });

  it('rejects a stale (superseded) id with conflict', async () => {
    const a = expectOk(
      await env.bus.run('create_block', { title: 'A', startAt: ist(D, '09:00'), endAt: ist(D, '10:00') }),
    );
    expectOk(await env.bus.run('move_block', { id: a.id, startAt: ist(D, '11:00'), endAt: ist(D, '12:00') }));
    const r = await env.bus.run('move_block', { id: a.id, startAt: ist(D, '13:00'), endAt: ist(D, '14:00') });
    expect(r.ok || r.error.code).toBe('conflict');
    const r2 = await env.bus.run('move_block', {
      id: 'missing',
      startAt: ist(D, '13:00'),
      endAt: ist(D, '14:00'),
    });
    expect(r2.ok || r2.error.code).toBe('not_found');
  });

  it('rejects a move onto another block', async () => {
    expectOk(
      await env.bus.run('create_block', { title: 'A', startAt: ist(D, '09:00'), endAt: ist(D, '10:00') }),
    );
    const b = expectOk(
      await env.bus.run('create_block', { title: 'B', startAt: ist(D, '10:00'), endAt: ist(D, '11:00') }),
    );
    const n = changeCount(env);
    const r = await env.bus.run('move_block', { id: b.id, startAt: ist(D, '09:30'), endAt: ist(D, '10:30') });
    expect(r.ok || r.error.code).toBe('overlap');
    expect(!r.ok && r.error.message).toContain('"A"');
    expect(changeCount(env)).toBe(n);
  });

  it('update_block edits title/project as a new version; publishToGoogle in place', async () => {
    const a = expectOk(
      await env.bus.run('create_block', { title: 'A', startAt: ist(D, '09:00'), endAt: ist(D, '10:00') }),
    );
    const u = expectOk(
      await env.bus.run('update_block', {
        id: a.id,
        title: 'Renamed',
        projectId: projectId(env, 'Side project'),
        publishToGoogle: true,
      }),
    );
    expect(u).toMatchObject({ title: 'Renamed', projectName: 'Side project', publishToGoogle: true });
    expect(u.id).not.toBe(a.id);
    expect(blockById(env, a.id)!.title).toBe('A');
    // publish flag only: no new version
    const u2 = expectOk(await env.bus.run('update_block', { id: u.id, publishToGoogle: false }));
    expect(u2.id).toBe(u.id);
  });
});

describe('fixed / protected locks (S3-26, S3-27, S4-36)', () => {
  let lockedId: string;
  beforeEach(async () => {
    lockedId = expectOk(
      await env.bus.run('create_block', {
        title: 'Interview',
        kind: 'meeting',
        protected: true,
        startAt: ist(D, '10:00'),
        endAt: ist(D, '11:00'),
      }),
    ).id;
  });

  it.each(['ai', 'mcp', 'import'] as const)(
    '%s cannot move, edit or delete a protected block',
    async (actor) => {
      const n = changeCount(env);
      const move = await env.bus.runRaw(
        'move_block',
        { id: lockedId, startAt: ist(D, '15:00'), endAt: ist(D, '16:00'), confirmLocked: true },
        { actor },
      );
      expect(move.ok || move.error.code).toBe('locked');
      const edit = await env.bus.runRaw('update_block', { id: lockedId, title: 'x' }, { actor });
      expect(edit.ok || edit.error.code).toBe('locked');
      const del = await env.bus.runRaw('delete_block', { id: lockedId }, { actor });
      expect(del.ok || del.error.code).toBe('locked');
      expect(changeCount(env)).toBe(n);
    },
  );

  it('a fixed (not protected) block is locked for the AI too', async () => {
    const f = expectOk(
      await env.bus.run('create_block', {
        title: 'Gym',
        kind: 'fixed',
        startAt: ist(D, '18:00'),
        endAt: ist(D, '19:00'),
      }),
    );
    const r = await env.bus.runRaw(
      'move_block',
      { id: f.id, startAt: ist(D, '19:00'), endAt: ist(D, '20:00') },
      { actor: 'ai' },
    );
    expect(r.ok || r.error.code).toBe('locked');
  });

  it('the user needs to confirm, then the move is allowed', async () => {
    const r = await env.bus.run('move_block', {
      id: lockedId,
      startAt: ist(D, '15:00'),
      endAt: ist(D, '16:00'),
    });
    expect(r.ok || r.error.code).toBe('confirmation_required');
    expect(!r.ok && r.error.field).toBe('confirmLocked');
    const ok = expectOk(
      await env.bus.run('move_block', {
        id: lockedId,
        startAt: ist(D, '15:00'),
        endAt: ist(D, '16:00'),
        confirmLocked: true,
      }),
    );
    expect(ok).toMatchObject({ protected: true, kind: 'meeting', localStart: '15:00' });
  });

  it('system (calendar sync) may update the meeting it owns', async () => {
    const r = await env.bus.runRaw(
      'move_block',
      { id: lockedId, startAt: ist(D, '16:00'), endAt: ist(D, '17:00') },
      { actor: 'system' },
    );
    expect(r.ok).toBe(true);
  });
});

describe('delete_block', () => {
  it('soft deletes, keeps the row, and undo restores it', async () => {
    const a = expectOk(
      await env.bus.run('create_block', { title: 'A', startAt: ist(D, '09:00'), endAt: ist(D, '10:00') }),
    );
    expectOk(await env.bus.run('delete_block', { id: a.id }));
    expect(blockById(env, a.id)!.deletedAt).not.toBeNull();
    expect(currentBlocks(env)).toHaveLength(0);
    expectOk(await env.bus.run('undo', {}));
    expect(blockById(env, a.id)!.deletedAt).toBeNull();
  });

  it('refuses a missing block', async () => {
    const r = await env.bus.run('delete_block', { id: 'nope' });
    expect(r.ok || r.error.code).toBe('not_found');
  });
});

describe('snooze_block / reschedule_block', () => {
  it('snoozes the reminder for 10 minutes without moving the block', async () => {
    const a = expectOk(
      await env.bus.run('create_block', { title: 'A', startAt: ist(D, '09:00'), endAt: ist(D, '10:00') }),
    );
    const s = expectOk(await env.bus.run('snooze_block', { id: a.id }));
    expect(s.snoozedUntil).toBe(ist(D, '08:10'));
    expect(blockById(env, a.id)).toMatchObject({ snoozedUntil: ist(D, '08:10'), supersededBy: null });
    const bad = await env.bus.run('snooze_block', { id: a.id, minutes: 0 });
    expect(bad.ok || bad.error.code).toBe('validation_error');
  });

  it('reschedules to the next free slot of the same length after the block', async () => {
    const a = expectOk(
      await env.bus.run('create_block', { title: 'A', startAt: ist(D, '09:00'), endAt: ist(D, '10:00') }),
    );
    expectOk(
      await env.bus.run('create_block', { title: 'B', startAt: ist(D, '10:00'), endAt: ist(D, '11:30') }),
    );
    const r = expectOk(await env.bus.run('reschedule_block', { id: a.id }));
    expect(r).toMatchObject({ localStart: '11:30', localEnd: '12:30', previousId: a.id });
    expect(blockById(env, a.id)!.supersededBy).toBe(r.id);
  });

  it('reschedules to an explicit start keeping the duration', async () => {
    const a = expectOk(
      await env.bus.run('create_block', { title: 'A', startAt: ist(D, '09:00'), endAt: ist(D, '10:00') }),
    );
    const r = expectOk(await env.bus.run('reschedule_block', { id: a.id, startAt: ist(D, '16:00') }));
    expect(r).toMatchObject({ localStart: '16:00', localEnd: '17:00' });
  });

  it('moves to the next working day when today is full', async () => {
    env.clock.now = new Date(ist(D, '19:30'));
    const a = expectOk(
      await env.bus.run('create_block', { title: 'Late', startAt: ist(D, '19:30'), endAt: ist(D, '20:00') }),
    );
    const r = expectOk(await env.bus.run('reschedule_block', { id: a.id }));
    expect(r).toMatchObject({ localDate: '2026-12-15', localStart: '09:00', localEnd: '09:30' });
  });
});

describe('get_day_plan / get_block_history', () => {
  it('returns current blocks, totals and the original plan on request (S2-08)', async () => {
    const career = projectId(env, 'Career');
    const ast = projectId(env, 'Side project');
    const a = expectOk(
      await env.bus.run('create_block', {
        title: 'Job hunt',
        projectId: career,
        startAt: ist(D, '09:00'),
        endAt: ist(D, '12:00'),
      }),
    );
    expectOk(
      await env.bus.run('create_block', {
        title: 'Break',
        kind: 'break',
        startAt: ist(D, '13:00'),
        endAt: ist(D, '14:00'),
      }),
    );
    expectOk(
      await env.bus.run('create_block', {
        title: 'Side project',
        projectId: ast,
        startAt: ist(D, '14:00'),
        endAt: ist(D, '15:00'),
      }),
    );
    expectOk(await env.bus.run('move_block', { id: a.id, startAt: ist(D, '09:30'), endAt: ist(D, '12:00') }));
    // another day is excluded
    expectOk(
      await env.bus.run('create_block', {
        title: 'Tomorrow',
        startAt: ist('2026-12-15', '09:00'),
        endAt: ist('2026-12-15', '10:00'),
      }),
    );

    const plan = expectOk(await env.bus.run('get_day_plan', { date: D }));
    expect(plan.blocks.map((b) => b.title)).toEqual(['Job hunt', 'Break', 'Side project']);
    expect(plan.superseded).toEqual([]);
    expect(plan.totals).toEqual({ plannedWorkMin: 210, careerMin: 150, breakMin: 60 });
    expect(plan.careerShare.share).toBeCloseTo(150 / 210);
    expect(plan.timezone).toBe('Asia/Kolkata');

    const withOriginal = expectOk(await env.bus.run('get_day_plan', { date: D, includeSuperseded: true }));
    expect(withOriginal.superseded.map((b) => [b.id, b.localStart])).toEqual([[a.id, '09:00']]);

    const week = expectOk(await env.bus.run('get_day_plan', { date: D, days: 7 }));
    expect(week.blocks).toHaveLength(4);
    const today = expectOk(await env.bus.run('get_day_plan', {}));
    expect(today.date).toBe(D);
  });

  it('get_block_history gives the version chain, revisions and change log', async () => {
    const a = expectOk(
      await env.bus.run('create_block', { title: 'A', startAt: ist(D, '09:00'), endAt: ist(D, '10:00') }),
    );
    const m1 = expectOk(
      await env.bus.run('move_block', { id: a.id, startAt: ist(D, '10:00'), endAt: ist(D, '11:00') }),
    );
    const m2 = expectOk(
      await env.bus.runRaw(
        'move_block',
        { id: m1.id, startAt: ist(D, '11:00'), endAt: ist(D, '12:00') },
        { actor: 'ai' },
      ),
    ) as { id: string };
    const h = expectOk(await env.bus.run('get_block_history', { id: m1.id }));
    expect(h.versions.map((v) => v.id)).toEqual([a.id, m1.id, m2.id]);
    expect(h.currentId).toBe(m2.id);
    expect(h.revisions.map((r) => r.actor)).toEqual(['user', 'user', 'ai']);
    const supersede = h.changes.find((c) => c.entityId === a.id && c.op === 'update');
    expect(supersede?.fields.map((f) => f.field)).toEqual(['supersededBy']);
    expect(h.changes.filter((c) => c.op === 'insert')).toHaveLength(3);
    const missing = await env.bus.run('get_block_history', { id: 'x' });
    expect(missing.ok || missing.error.code).toBe('not_found');
  });
});

describe('list_activity for the Timeline recorded lane', () => {
  it('returns live intervals overlapping the range with check-in text; read-only', async () => {
    const now = new Date().toISOString();
    const base = { createdAt: now, updatedAt: now };
    env.db
      .insert(checkins)
      .values({
        id: 'c1',
        ...base,
        dueAt: ist(D, '10:00'),
        periodStart: ist(D, '09:00'),
        periodEnd: ist(D, '10:00'),
        status: 'answered',
        rawText: 'mock interview answers',
      })
      .run();
    env.db
      .insert(activityIntervals)
      .values([
        {
          id: 'i1',
          ...base,
          startAt: ist(D, '09:00'),
          endAt: ist(D, '10:00'),
          source: 'confirmed',
          label: 'Prep',
          checkinId: 'c1',
        },
        { id: 'i2', ...base, startAt: ist(D, '10:00'), endAt: ist(D, '10:30'), source: 'timer' },
        {
          id: 'i3',
          ...base,
          startAt: ist(D, '11:00'),
          endAt: ist(D, '12:00'),
          source: 'unknown',
          deletedAt: now,
        },
        {
          id: 'i4',
          ...base,
          startAt: ist('2026-12-15', '09:00'),
          endAt: ist('2026-12-15', '10:00'),
          source: 'timer',
        },
      ])
      .run();
    const n = changeCount(env);
    const out = expectOk(
      await env.bus.run('list_activity', { from: ist(D, '00:00'), to: ist(D, '23:59'), withChanges: true }),
    );
    expect(out.intervals.map((i) => [i.id, i.source, i.checkinText])).toEqual([
      ['i1', 'confirmed', 'mock interview answers'],
      ['i2', 'timer', null],
    ]);
    expect(out.changes).toEqual([]);
    expect(changeCount(env)).toBe(n);
    const bad = await env.bus.run('list_activity', { from: 'x', to: 'y' });
    expect(bad.ok || bad.error.code).toBe('validation_error');
  });
});
