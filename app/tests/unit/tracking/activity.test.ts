import { afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { changeLog } from '@core/db/schema';
import { MON, expectOk, ist, trackingEnv, type TrackingEnv } from './helpers';

let env: TrackingEnv;
afterEach(() => env?.close());

describe('record_activity / list_activity', () => {
  it('confirmed Learning 11:45–12:15 splits a 10:30–12:30 timer interval, logged in the same batch (S2-15)', async () => {
    env = trackingEnv(ist(MON, '13:00'));
    const timer = expectOk(
      await env.bus.run('record_activity', {
        startAt: ist(MON, '10:30'),
        endAt: ist(MON, '12:30'),
        source: 'timer',
        projectId: env.project('Career'),
      }),
    );
    const res = await env.bus.run('record_activity', {
      startAt: ist(MON, '11:45'),
      endAt: ist(MON, '12:15'),
      projectId: env.project('Learning'),
      label: 'Learning hotfix',
    });
    const out = expectOk(res);
    expect(out.trims).toHaveLength(1);
    expect(out.trims[0]).toMatchObject({ intervalId: timer.ids[0], kind: 'split' });
    expect(env.intervals().map((i) => [i.source, i.startAt, i.endAt])).toEqual([
      ['timer', ist(MON, '10:30'), ist(MON, '11:45')],
      ['confirmed', ist(MON, '11:45'), ist(MON, '12:15')],
      ['timer', ist(MON, '12:15'), ist(MON, '12:30')],
    ]);
    const batch = res.ok ? res.undoToken! : '';
    const logged = env.db.select().from(changeLog).where(eq(changeLog.batchId, batch)).all();
    expect(logged.map((l) => l.entity)).toEqual([
      'activity_intervals',
      'activity_intervals',
      'activity_intervals',
    ]);
    // one undo restores the original timer interval
    expectOk(await env.bus.run('undo', {}));
    expect(env.intervals().map((i) => [i.startAt, i.endAt])).toEqual([
      [ist(MON, '10:30'), ist(MON, '12:30')],
    ]);
  });

  it('a covering interval soft-deletes the older one; newer timer beats confirmed too (S2-16)', async () => {
    env = trackingEnv(ist(MON, '13:00'));
    const p = env.project('Career');
    expectOk(
      await env.bus.run('record_activity', {
        startAt: ist(MON, '10:00'),
        endAt: ist(MON, '10:30'),
        source: 'timer',
        projectId: p,
      }),
    );
    const cover = expectOk(
      await env.bus.run('record_activity', {
        startAt: ist(MON, '09:50'),
        endAt: ist(MON, '10:40'),
        projectId: p,
      }),
    );
    expect(cover.trims[0]?.kind).toBe('remove');
    expect(env.intervals()).toHaveLength(1);
    const back = expectOk(
      await env.bus.run('record_activity', {
        startAt: ist(MON, '10:30'),
        endAt: ist(MON, '11:00'),
        source: 'timer',
        projectId: p,
      }),
    );
    expect(back.trims[0]?.kind).toBe('trim_end');
    expect(env.intervals().map((i) => [i.source, i.startAt, i.endAt])).toEqual([
      ['confirmed', ist(MON, '09:50'), ist(MON, '10:30')],
      ['timer', ist(MON, '10:30'), ist(MON, '11:00')],
    ]);
  });

  it('suggested and unknown never change recorded rows (S2-17); bad ranges and sources are rejected (S2-18)', async () => {
    env = trackingEnv(ist(MON, '13:00'));
    expectOk(
      await env.bus.run('record_activity', {
        startAt: ist(MON, '10:00'),
        endAt: ist(MON, '11:00'),
        source: 'timer',
      }),
    );
    const sug = expectOk(
      await env.bus.run('record_activity', {
        startAt: ist(MON, '10:30'),
        endAt: ist(MON, '11:30'),
        source: 'suggested',
      }),
    );
    expect(sug.trims).toEqual([]);
    const unk = expectOk(
      await env.bus.run('record_activity', {
        startAt: ist(MON, '10:30'),
        endAt: ist(MON, '11:30'),
        source: 'unknown',
      }),
    );
    expect(unk.trims).toEqual([]);
    const timer = env.intervals().find((i) => i.source === 'timer')!;
    expect([timer.startAt, timer.endAt]).toEqual([ist(MON, '10:00'), ist(MON, '11:00')]);
    const unknown = env.intervals().find((i) => i.source === 'unknown')!;
    expect([unknown.startAt, unknown.endAt]).toEqual([ist(MON, '11:00'), ist(MON, '11:30')]);

    const bad = await env.bus.run('record_activity', {
      startAt: ist(MON, '12:00'),
      endAt: ist(MON, '12:00'),
    });
    expect(!bad.ok && bad.error).toMatchObject({ code: 'validation_error', field: 'endAt' });
    const badSource = await env.bus.runRaw('record_activity', {
      startAt: ist(MON, '12:00'),
      endAt: ist(MON, '12:30'),
      source: 'guess',
    });
    expect(!badSource.ok && badSource.error.field).toBe('source');
    const badProject = await env.bus.run('record_activity', {
      startAt: ist(MON, '12:00'),
      endAt: ist(MON, '12:30'),
      projectId: 'nope',
    });
    expect(!badProject.ok && badProject.error.code).toBe('not_found');
  });

  it('a confirmed entry during a running timer is not overwritten when the timer stops (checkpoint)', async () => {
    env = trackingEnv(ist(MON, '10:00'));
    const t = env.task('Prep');
    expectOk(await env.bus.run('start_session', { taskId: t }));
    env.at(ist(MON, '10:50'));
    expectOk(
      await env.bus.run('record_activity', {
        startAt: ist(MON, '10:20'),
        endAt: ist(MON, '10:40'),
        projectId: env.project('Learning'),
      }),
    );
    env.at(ist(MON, '11:00'));
    expectOk(await env.bus.run('stop_session', {}));
    expect(env.intervals().map((i) => [i.source, i.startAt, i.endAt])).toEqual([
      ['timer', ist(MON, '10:00'), ist(MON, '10:20')],
      ['confirmed', ist(MON, '10:20'), ist(MON, '10:40')],
      ['timer', ist(MON, '10:40'), ist(MON, '10:50')],
      ['timer', ist(MON, '10:50'), ist(MON, '11:00')],
    ]);
  });

  it('list_activity returns rows in range plus the live provisional timer', async () => {
    env = trackingEnv(ist(MON, '09:00'));
    expectOk(await env.bus.run('record_activity', { startAt: ist(MON, '09:00'), endAt: ist(MON, '09:30') }));
    env.at(ist(MON, '10:00'));
    expectOk(await env.bus.run('start_session', { projectId: env.project('Side project'), label: 'Growth' }));
    env.at(ist(MON, '10:25'));
    const out = expectOk(
      await env.bus.run('list_activity', { from: ist(MON, '00:00'), to: ist(MON, '23:59') }),
    );
    expect(out.intervals.map((i) => [i.source, i.provisional, i.endAt])).toEqual([
      ['confirmed', false, ist(MON, '09:30')],
      ['timer', true, ist(MON, '10:25')],
    ]);
    const stored = expectOk(
      await env.bus.run('list_activity', {
        from: ist(MON, '00:00'),
        to: ist(MON, '23:59'),
        includeProvisional: false,
      }),
    );
    expect(stored.intervals).toHaveLength(1);
    const bad = await env.bus.run('list_activity', { from: ist(MON, '10:00'), to: ist(MON, '09:00') });
    expect(!bad.ok && bad.error.field).toBe('to');
  });

  it('list_activity withChanges returns the change-log entries of stored intervals only', async () => {
    env = trackingEnv(ist(MON, '09:00'));
    const rec = expectOk(
      await env.bus.run('record_activity', { startAt: ist(MON, '09:00'), endAt: ist(MON, '09:30') }),
    );
    env.at(ist(MON, '10:00'));
    expectOk(await env.bus.run('start_session', { projectId: env.project('Side project'), label: 'Growth' }));
    env.at(ist(MON, '10:20'));
    const out = expectOk(
      await env.bus.run('list_activity', {
        from: ist(MON, '00:00'),
        to: ist(MON, '23:59'),
        withChanges: true,
      }),
    );
    expect(out.intervals).toHaveLength(2);
    expect(out.changes?.map((c) => [c.entityId, c.command])).toEqual([[rec.ids[0], 'record_activity']]);
    const plain = expectOk(
      await env.bus.run('list_activity', { from: ist(MON, '00:00'), to: ist(MON, '23:59') }),
    );
    expect(plain.changes).toBeUndefined();
  });
});
