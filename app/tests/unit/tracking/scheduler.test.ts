import { afterEach, describe, expect, it } from 'vitest';
import { readState, writeState } from '@core/scheduler/state';
import { MON, byStatus, expectOk, ist, trackingEnv, type TrackingEnv } from './helpers';

let env: TrackingEnv;
afterEach(() => env?.close());

const WED = '2026-12-16';
const THU = '2026-12-17';
const at = (d: string, t: string, plusSec = 0) =>
  new Date(Date.parse(ist(d, t)) + plusSec * 1000).toISOString();

/** Simulate the 30 s interval between two instants. */
async function runTicks(s: ReturnType<TrackingEnv['scheduler']>, from: string, to: string) {
  for (let t = Date.parse(from); t <= Date.parse(to); t += 30_000) {
    env.at(new Date(t).toISOString());
    await s.tick();
  }
}

describe('scheduler', () => {
  it('tick writes the heartbeat, raises a check-in with notification + mini window, refreshes the tray', async () => {
    env = trackingEnv(at(MON, '09:59', 45));
    const s = env.scheduler();
    expectOk(
      await env.bus.run('start_session', { projectId: env.project('Career'), label: 'Interview prep' }),
    );
    await runTicks(s, at(MON, '09:59', 45), at(MON, '10:00', 15));
    expect(readState(env.db, 'heartbeat')).toBe(at(MON, '10:00', 15));
    const notes = env.platform.calls.filter((c) => c.fn === 'notify');
    expect(notes).toHaveLength(1);
    expect((notes[0]!.args[0] as { title: string }).title).toBe('Check-in 10:00');
    const opens = env.platform.calls.filter((c) => c.fn === 'openQuickCheckin');
    expect(opens).toHaveLength(1);
    expect(opens[0]!.args[0]).toMatchObject({ reason: 'checkin_due' });
    expect(env.platform.trayTitle).toBe('▶ Interview prep 0:00');
    env.at(at(MON, '10:35'));
    await s.tick();
    expect(env.platform.trayTitle).toBe('▶ Interview prep 0:35');
  });

  it('sleep 11:10 → 13:10 with a timer running: stop at 11:10, no 12/13 check-ins, exactly one catch-up (S2-26)', async () => {
    env = trackingEnv(at(WED, '10:00'));
    const s = env.scheduler();
    await s.tick();
    expectOk(await env.bus.run('record_checkin', { kind: 'not_working' }));
    expectOk(await env.bus.run('start_session', { taskId: env.task('DDIA') }));
    await runTicks(s, at(WED, '10:00', 30), at(WED, '11:10'));
    await s.power('suspend');
    env.at(at(WED, '12:00'));
    await s.tick(); // suspended: no-op
    env.at(at(WED, '13:10'));
    const out = await s.power('resume');
    expect(out).toMatchObject({ gapMinutes: 120 });
    const sessions = env.allSessions();
    expect(sessions[0]).toMatchObject({ state: 'stopped', endedAt: at(WED, '11:10') });
    const all = env.allCheckins();
    expect(all.filter((c) => c.dueAt === at(WED, '12:00') || c.dueAt === at(WED, '13:00'))).toHaveLength(0);
    // the 11:00 check-in was pending; it is merged into the single catch-up
    const pending = byStatus(all, 'pending');
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      catchUp: true,
      dueAt: at(WED, '13:10'),
      periodStart: at(WED, '10:00'),
      periodEnd: at(WED, '13:10'),
    });
    const unknown = env.intervals().filter((i) => i.source === 'unknown');
    expect(unknown.map((i) => [i.startAt, i.endAt])).toEqual([[at(WED, '11:10'), at(WED, '13:10')]]);
    // the next tick does not replace the catch-up
    env.at(at(WED, '13:10', 30));
    await s.tick();
    expect(byStatus(env.allCheckins(), 'pending')[0]?.id).toBe(pending[0]!.id);
    // answering the catch-up with a correction trims the unknown placeholder (A-15)
    expectOk(
      await env.bus.run('record_checkin', {
        kind: 'correct',
        intervals: [{ startAt: at(WED, '11:10'), endAt: at(WED, '12:00'), projectId: env.project('Career') }],
      }),
    );
    expect(
      env
        .intervals()
        .filter((i) => i.source === 'unknown')
        .map((i) => i.startAt),
    ).toEqual([at(WED, '12:00')]);
  });

  it('crash at 11:20, relaunch at 11:50: session stopped at last heartbeat, one catch-up, unknown 11:20–11:50 (S2-13)', async () => {
    env = trackingEnv(at(THU, '11:00'));
    let s = env.scheduler();
    await s.tick();
    expectOk(await env.bus.run('start_session', { taskId: env.task('Applications') }));
    await runTicks(s, at(THU, '11:00', 30), at(THU, '11:20'));
    // process killed — a new scheduler starts at 11:50
    env.at(at(THU, '11:50'));
    s = env.scheduler();
    const out = await s.launch();
    expect(out?.stoppedSessionId).toBeTruthy();
    expect(env.allSessions()[0]).toMatchObject({ state: 'stopped', endedAt: at(THU, '11:20') });
    expect(env.platform.trayTitle).toBe('');
    const pending = byStatus(env.allCheckins(), 'pending');
    expect(pending).toHaveLength(1);
    // the pending 11:00 check-in (09:00–11:00) is merged into the catch-up
    expect(pending[0]).toMatchObject({
      catchUp: true,
      periodStart: at(THU, '09:00'),
      periodEnd: at(THU, '11:50'),
    });
    expect(
      env
        .intervals()
        .filter((i) => i.source === 'unknown')
        .map((i) => [i.startAt, i.endAt]),
    ).toEqual([[at(THU, '11:20'), at(THU, '11:50')]]);
  });

  it('app closed 14:30 → 17:10 without a timer: one catch-up, not one per hour (S2-30)', async () => {
    env = trackingEnv(at(MON, '14:00'));
    let s = env.scheduler();
    await s.tick();
    expectOk(await env.bus.run('record_checkin', { kind: 'break' }));
    await runTicks(s, at(MON, '14:00', 30), at(MON, '14:30'));
    env.at(at(MON, '17:10'));
    s = env.scheduler();
    await s.launch();
    const all = env.allCheckins();
    expect(all).toHaveLength(2);
    expect(byStatus(all, 'pending')[0]).toMatchObject({
      catchUp: true,
      periodStart: at(MON, '14:30'),
      periodEnd: at(MON, '17:10'),
    });
  });

  it('a quick relaunch keeps the timer running; lock without suspend never creates a catch-up (S2-27)', async () => {
    env = trackingEnv(at(MON, '10:05'));
    let s = env.scheduler();
    expectOk(await env.bus.run('start_session', { taskId: env.task('X') }));
    await s.tick();
    env.at(at(MON, '10:07'));
    s = env.scheduler();
    await s.launch();
    expect(env.allSessions()[0]?.state).toBe('running');
    await s.power('lock-screen');
    env.at(at(MON, '10:40'));
    await s.power('unlock-screen');
    expect(env.allCheckins().filter((c) => c.catchUp)).toHaveLength(0);
    expect(env.allSessions()[0]?.state).toBe('running');
  });

  it('restart mid-day neither duplicates nor loses check-ins (S2-32)', async () => {
    env = trackingEnv(at(MON, '09:59'));
    let s = env.scheduler();
    await runTicks(s, at(MON, '09:59'), at(MON, '10:01'));
    s = env.scheduler();
    await s.launch();
    await runTicks(s, at(MON, '10:01', 30), at(MON, '10:03'));
    expect(env.allCheckins()).toHaveLength(1);
  });

  it('block reminders fire once 5 min before and at the end, also across a relaunch (S2-33)', async () => {
    env = trackingEnv(at(MON, '10:50'));
    const s = env.scheduler();
    expectOk(
      await env.bus.run(
        'record_checkin',
        { kind: 'break', periodStart: at(MON, '09:00'), periodEnd: at(MON, '10:00') },
        { actor: 'import' },
      ),
    );
    env.block({ title: 'Interview prep', start: at(MON, '11:00'), end: at(MON, '12:00'), project: 'Career' });
    env.block({
      title: 'Recruiter follow-ups',
      start: at(MON, '12:00'),
      end: at(MON, '12:30'),
      project: 'Career',
    });
    await runTicks(s, at(MON, '10:54'), at(MON, '10:57'));
    const s2 = env.scheduler();
    await runTicks(s2, at(MON, '10:56'), at(MON, '10:57'));
    await runTicks(s2, at(MON, '12:00'), at(MON, '12:01'));
    const titles = env.platform.calls
      .filter((c) => c.fn === 'notify')
      .map((c) => (c.args[0] as { title: string }).title)
      .filter((t) => !t.startsWith('Check-in'));
    expect(titles).toEqual([
      'Interview prep starts in 5 min',
      'Interview prep ended — switch to Recruiter follow-ups?',
    ]);
    const opens = env.platform.calls.filter((c) => c.fn === 'openQuickCheckin').map((c) => c.args[0]);
    expect(opens[0]).toMatchObject({ reason: 'block_start_soon' });
  });

  it('a snoozed block skips its start reminder and asks once when the snooze ends', async () => {
    env = trackingEnv(at(MON, '10:55'));
    const s = env.scheduler();
    const id = env.block({
      title: 'Deep work',
      start: at(MON, '11:00'),
      end: at(MON, '12:00'),
      project: 'Learning',
    });
    const { planBlocks } = await import('@core/db/schema');
    const { eq } = await import('drizzle-orm');
    env.db
      .update(planBlocks)
      .set({ snoozedUntil: at(MON, '11:05') })
      .where(eq(planBlocks.id, id))
      .run();
    await s.tick();
    env.at(at(MON, '11:05', 30));
    await s.tick();
    await s.tick();
    const titles = env.platform.calls
      .filter((c) => c.fn === 'notify')
      .map((c) => (c.args[0] as { title: string }).title)
      .filter((t) => !t.startsWith('Check-in'));
    expect(titles).toEqual(['Deep work — start now?']);
  });

  it('nudges once when idle with a running timer', async () => {
    env = trackingEnv(at(MON, '10:05'));
    let idle = 0;
    const s = env.scheduler(() => idle);
    expectOk(await env.bus.run('start_session', { taskId: env.task('X') }));
    idle = 16 * 60;
    await s.tick();
    await s.tick();
    idle = 5;
    await s.tick();
    const titles = env.platform.calls
      .filter((c) => c.fn === 'notify')
      .map((c) => (c.args[0] as { title: string }).title)
      .filter((t) => !t.startsWith('Check-in'));
    expect(titles).toEqual(['Still on X?']);
  });

  it('a stale suspend marker older than the heartbeat is ignored at launch', async () => {
    env = trackingEnv(at(MON, '10:00'));
    writeState(env.db, 'suspend', at(MON, '08:00'), new Date());
    writeState(env.db, 'heartbeat', at(MON, '09:58'), new Date());
    const s = env.scheduler();
    const out = await s.launch();
    expect(out?.gapMinutes).toBe(2);
    expect(readState(env.db, 'suspend')).toBeNull();
  });

  it('a fresh install does not ask about the slot before its first launch', async () => {
    env = trackingEnv(at(MON, '10:20'));
    const s = env.scheduler();
    await s.launch();
    expect(env.allCheckins()).toHaveLength(0);
    expect(env.platform.calls.filter((c) => c.fn === 'openQuickCheckin')).toHaveLength(0);
    env.at(at(MON, '11:00'));
    await s.tick();
    expect(env.allCheckins()).toHaveLength(1);
  });
});
