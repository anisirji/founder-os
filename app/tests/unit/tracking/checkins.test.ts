import { afterEach, describe, expect, it } from 'vitest';
import { MON, SUN, byStatus, expectOk, ist, trackingEnv, type TrackingEnv } from './helpers';

let env: TrackingEnv;
afterEach(() => env?.close());

const tick = async () => expectOk(await env.bus.run('scheduler_tick', {}, { actor: 'system' }));

describe('check-in state machine', () => {
  it('10:00 on a day without blocks → one pending check-in for 09:00–10:00 (S2-19)', async () => {
    env = trackingEnv(ist(MON, '09:59'));
    expect((await tick()).createdCheckinId).toBeNull();
    env.at(new Date(Date.parse(ist(MON, '10:00')) + 30_000).toISOString());
    const out = await tick();
    expect(out.createdCheckinId).not.toBeNull();
    const all = env.allCheckins();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      status: 'pending',
      dueAt: ist(MON, '10:00'),
      periodStart: ist(MON, '09:00'),
      periodEnd: ist(MON, '10:00'),
    });
    // idempotent: another tick in the same slot changes nothing
    expect((await tick()).createdCheckinId).toBeNull();
    expect(env.allCheckins()).toHaveLength(1);
  });

  it('meeting / protected / break suppress; fixed does not; block end is not suppressed (S2-20, S2-21)', async () => {
    env = trackingEnv(ist(MON, '10:00'));
    env.block({ title: 'Standup', start: ist(MON, '10:00'), end: ist(MON, '11:00'), kind: 'meeting' });
    expect((await tick()).createdCheckinId).toBeNull();
    env.at(ist(MON, '11:00'));
    expect((await tick()).createdCheckinId).not.toBeNull(); // block end → not suppressed
    env.block({
      title: 'Deep',
      start: ist(MON, '11:30'),
      end: ist(MON, '12:30'),
      kind: 'flexible',
      protected: true,
    });
    env.at(ist(MON, '12:00'));
    expect((await tick()).createdCheckinId).toBeNull();
    env.block({ title: 'Lunch', start: ist(MON, '13:00'), end: ist(MON, '14:00'), kind: 'break' });
    env.at(ist(MON, '13:00'));
    expect((await tick()).createdCheckinId).toBeNull();
    env.block({ title: 'Client call', start: ist(MON, '14:00'), end: ist(MON, '16:00'), kind: 'fixed' });
    env.at(ist(MON, '15:00'));
    expect((await tick()).createdCheckinId).not.toBeNull(); // fixed ≠ suppressed
  });

  it('a pending 12:00 becomes missed when 14:00 is due, period merges back to the last answer (S2-22)', async () => {
    env = trackingEnv(ist(MON, '11:00'));
    await tick();
    expectOk(await env.bus.run('record_checkin', { kind: 'not_working' }));
    env.at(ist(MON, '12:00'));
    await tick();
    env.block({ title: 'Lunch', start: ist(MON, '13:00'), end: ist(MON, '14:00'), kind: 'break' });
    env.at(ist(MON, '13:00'));
    await tick();
    env.at(ist(MON, '14:00'));
    await tick();
    const all = env.allCheckins();
    expect(byStatus(all, 'pending')).toHaveLength(1);
    expect(all.find((c) => c.dueAt === ist(MON, '12:00'))?.status).toBe('missed');
    expect(byStatus(all, 'pending')[0]).toMatchObject({
      dueAt: ist(MON, '14:00'),
      periodStart: ist(MON, '11:00'),
    });
  });

  it('no check-ins outside working hours or on Sunday; stale slots are not raised (S2-23)', async () => {
    env = trackingEnv(ist(MON, '08:30'));
    await tick();
    env.at(ist(MON, '21:00'));
    await tick();
    env.at(ist(SUN, '12:00'));
    await tick();
    expect(env.allCheckins()).toHaveLength(0);
  });

  it('the first period of a new day starts at 09:00; yesterday’s pending becomes missed (S2-29)', async () => {
    env = trackingEnv(ist(MON, '20:00'));
    await tick();
    expect(byStatus(env.allCheckins(), 'pending')).toHaveLength(1);
    env.at(ist('2026-12-15', '10:00'));
    await tick();
    const all = env.allCheckins();
    expect(all.find((c) => c.dueAt === ist(MON, '20:00'))?.status).toBe('missed');
    expect(byStatus(all, 'pending')[0]).toMatchObject({ periodStart: ist('2026-12-15', '09:00') });
  });
});

describe('record_checkin / skip_checkin / get_pending_checkin', () => {
  it('pre-fill shows planned block, timer and untracked minutes; on_plan confirms the planned untracked time (S2-24)', async () => {
    env = trackingEnv(ist(MON, '10:00'));
    const t = env.task('Interview prep');
    env.block({
      title: 'Interview prep',
      start: ist(MON, '10:00'),
      end: ist(MON, '11:00'),
      project: 'Career',
      taskId: t,
    });
    expectOk(await env.bus.run('start_session', { taskId: t }));
    env.at(ist(MON, '10:35'));
    expectOk(await env.bus.run('pause_session', {}));
    env.at(ist(MON, '11:00'));
    await tick();
    const pending = expectOk(await env.bus.run('get_pending_checkin', {})).checkin!;
    expect(pending).toMatchObject({
      periodStart: ist(MON, '09:00'),
      recordedMin: 35,
      timerMin: 35,
      untrackedMin: 85,
      catchUp: false,
    });
    expect(pending.planned).toMatchObject({ title: 'Interview prep', minutes: 60 });

    const ans = expectOk(
      await env.bus.run('record_checkin', {
        kind: 'on_plan',
        doingText: 'mock answers',
        nextIntent: 'recruiter follow-ups',
      }),
    );
    expect(ans.intervalIds).toHaveLength(1);
    const c = env.allCheckins()[0]!;
    expect(c).toMatchObject({
      status: 'answered',
      responseKind: 'on_plan',
      answeredAt: ist(MON, '11:00'),
      doingText: 'mock answers',
      nextIntent: 'recruiter follow-ups',
    });
    const confirmed = env.intervals().filter((i) => i.source === 'confirmed');
    expect(confirmed.map((i) => [i.startAt, i.endAt, i.taskId, i.checkinId])).toEqual([
      [ist(MON, '10:35'), ist(MON, '11:00'), t, c.id],
    ]);
    expect(env.platform.calls.some((x) => x.fn === 'closeQuickCheckin')).toBe(true);
    expect(expectOk(await env.bus.run('get_pending_checkin', {})).checkin).toBeNull();
  });

  it('Correct with "11:45–12:15 Learning hotfix" writes confirmed intervals and trims the timer (S2-25)', async () => {
    env = trackingEnv(ist(MON, '11:30'));
    const t = env.task('Prep');
    expectOk(await env.bus.run('start_session', { taskId: t }));
    env.at(ist(MON, '12:00'));
    await tick();
    env.at(ist(MON, '12:20'));
    const out = expectOk(
      await env.bus.run('record_checkin', { kind: 'correct', rawText: '11:45–12:15 Learning hotfix' }),
    );
    expect(out.needsInterpretation).toBe(false);
    const learning = env.intervals().find((i) => i.source === 'confirmed')!;
    expect(learning).toMatchObject({
      startAt: ist(MON, '11:45'),
      endAt: ist(MON, '12:15'),
      projectId: env.project('Learning'),
      label: 'hotfix',
    });
    expect(
      env
        .intervals()
        .filter((i) => i.source === 'timer')
        .map((i) => [i.startAt, i.endAt]),
    ).toEqual([
      [ist(MON, '11:30'), ist(MON, '11:45')],
      [ist(MON, '12:15'), ist(MON, '12:20')],
    ]);
  });

  it('break writes non-work time; skip closes the period (A-11, A-35)', async () => {
    env = trackingEnv(ist(MON, '10:00'));
    await tick();
    expectOk(await env.bus.run('record_checkin', { kind: 'break' }));
    expect(env.intervals()[0]).toMatchObject({ isWork: false, label: 'Break', source: 'confirmed' });
    env.at(ist(MON, '11:00'));
    await tick();
    expectOk(await env.bus.run('skip_checkin', {}));
    env.at(ist(MON, '12:00'));
    await tick();
    const pending = byStatus(env.allCheckins(), 'pending')[0]!;
    expect(pending.periodStart).toBe(ist(MON, '11:00'));
    const again = await env.bus.run('skip_checkin', { checkinId: env.allCheckins()[1]!.id });
    expect(!again.ok && again.error.code).toBe('conflict');
  });

  it('something else: with a project → confirmed for it; with unparseable text → stored raw for AI', async () => {
    env = trackingEnv(ist(MON, '10:00'));
    await tick();
    expectOk(
      await env.bus.run('record_checkin', {
        kind: 'other',
        projectId: env.project('Personal'),
        doingText: 'landing page',
      }),
    );
    expect(env.intervals()[0]).toMatchObject({
      projectId: env.project('Personal'),
      label: 'landing page',
      isWork: true,
    });
    env.at(ist(MON, '11:00'));
    await tick();
    const out = expectOk(
      await env.bus.run('record_checkin', {
        kind: 'voice',
        rawText: 'Lunch, then the demo class until a parent called',
      }),
    );
    expect(out.needsInterpretation).toBe(true);
    const c = env.allCheckins()[1]!;
    expect(c).toMatchObject({
      status: 'answered',
      needsInterpretation: true,
      rawText: 'Lunch, then the demo class until a parent called',
    });
    // the AI domain answers it later with intervals (re-open allowed only while it needs interpretation)
    const fix = expectOk(
      await env.bus.run(
        'record_checkin',
        {
          checkinId: c.id,
          kind: 'voice',
          intervals: [
            {
              startAt: ist(MON, '10:00'),
              endAt: ist(MON, '10:30'),
              projectId: env.project('Side project'),
              label: 'Demo class',
            },
          ],
        },
        { actor: 'ai' },
      ),
    );
    expect(fix.needsInterpretation).toBe(false);
    const listed = expectOk(
      await env.bus.run('list_activity', { from: ist(MON, '10:00'), to: ist(MON, '10:30') }),
    ).intervals;
    expect(listed.find((i) => i.checkinId === c.id)?.checkinText).toBe(
      'Lunch, then the demo class until a parent called',
    );
    const again = await env.bus.run('record_checkin', { checkinId: c.id, kind: 'on_plan' });
    expect(!again.ok && again.error.code).toBe('conflict');
  });

  it('validation: no pending, empty correction, bad intervals; import creates an answered row', async () => {
    env = trackingEnv(ist(MON, '10:00'));
    const none = await env.bus.run('record_checkin', { kind: 'on_plan' });
    expect(!none.ok && none.error.code).toBe('not_found');
    await tick();
    const empty = await env.bus.run('record_checkin', { kind: 'correct' });
    expect(!empty.ok && empty.error.field).toBe('rawText');
    const bad = await env.bus.run('record_checkin', {
      kind: 'correct',
      intervals: [{ startAt: ist(MON, '09:30'), endAt: ist(MON, '09:00') }],
    });
    expect(!bad.ok && bad.error.field).toBe('intervals.0.endAt');
    const badKind = await env.bus.runRaw('record_checkin', { kind: 'maybe' });
    expect(!badKind.ok && badKind.error.field).toBe('kind');
    const imp = expectOk(
      await env.bus.run(
        'record_checkin',
        {
          kind: 'correct',
          periodStart: ist('2026-12-12', '10:00'),
          periodEnd: ist('2026-12-12', '11:00'),
          intervals: [
            {
              startAt: ist('2026-12-12', '10:00'),
              endAt: ist('2026-12-12', '11:00'),
              projectId: env.project('Career'),
            },
          ],
        },
        { actor: 'import' },
      ),
    );
    expect(env.allCheckins().find((c) => c.id === imp.checkinId)?.status).toBe('answered');
    expect(byStatus(env.allCheckins(), 'pending')).toHaveLength(1);
  });

  it('undo of an answer restores the pending check-in and removes the intervals', async () => {
    env = trackingEnv(ist(MON, '10:00'));
    await tick();
    expectOk(await env.bus.run('record_checkin', { kind: 'break' }));
    expectOk(await env.bus.run('undo', {}));
    expect(env.allCheckins()[0]?.status).toBe('pending');
    expect(env.intervals()).toHaveLength(0);
  });
});
