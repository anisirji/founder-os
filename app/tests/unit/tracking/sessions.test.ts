import { afterEach, describe, expect, it } from 'vitest';
import { MON, expectOk, ist, trackingEnv, type TrackingEnv } from './helpers';

let env: TrackingEnv;
afterEach(() => env?.close());

describe('sessions', () => {
  it('start_session runs one timer and shows it in the tray', async () => {
    env = trackingEnv(ist(MON, '10:00'));
    const taskId = env.task('Interview prep');
    const out = expectOk(await env.bus.run('start_session', { taskId }));
    expect(out.session.state).toBe('running');
    expect(out.session.projectId).toBe(env.project('Career'));
    expect(out.stoppedSessionId).toBeNull();
    env.at(ist(MON, '10:35'));
    const cur = expectOk(await env.bus.run('get_current_session', {}));
    expect(cur.session?.elapsedSec).toBe(35 * 60);
    expect(cur.session?.title).toBe('Interview prep');
    // tray is refreshed after commit
    expectOk(await env.bus.run('pause_session', {}));
    expect(env.platform.trayTitle).toBe('⏸ Interview prep 0:35');
  });

  it('starting another task stops the first; never two running (S2-10)', async () => {
    env = trackingEnv(ist(MON, '10:00'));
    const a = env.task('A');
    const b = env.task('B', 'Learning');
    const first = expectOk(await env.bus.run('start_session', { taskId: a }));
    env.at(ist(MON, '10:20'));
    const second = expectOk(await env.bus.run('start_session', { taskId: b }));
    expect(second.stoppedSessionId).toBe(first.session.id);
    const all = env.allSessions();
    expect(all.filter((s) => s.state === 'running')).toHaveLength(1);
    expect(all.find((s) => s.id === first.session.id)?.endedAt).toBe(ist(MON, '10:20'));
    const ivs = env.intervals();
    expect(ivs).toHaveLength(1);
    expect(ivs[0]).toMatchObject({
      source: 'timer',
      startAt: ist(MON, '10:00'),
      endAt: ist(MON, '10:20'),
      taskId: a,
    });
  });

  it('pause 14:20 → resume 14:25 adds 300 000 ms and splits the timer intervals (S2-11)', async () => {
    env = trackingEnv(ist(MON, '14:00'));
    const t = env.task('Deep work', 'Side project');
    expectOk(await env.bus.run('start_session', { taskId: t }));
    env.at(ist(MON, '14:20'));
    expectOk(await env.bus.run('pause_session', {}));
    env.at(ist(MON, '14:25'));
    const resumed = expectOk(await env.bus.run('resume_session', {}));
    expect(resumed.session.pausedMs).toBe(300_000);
    env.at(ist(MON, '15:00'));
    const stopped = expectOk(await env.bus.run('stop_session', {}));
    expect(stopped.session.state).toBe('stopped');
    expect(stopped.session.pausedMs).toBe(300_000);
    expect(env.intervals().map((i) => [i.startAt, i.endAt])).toEqual([
      [ist(MON, '14:00'), ist(MON, '14:20')],
      [ist(MON, '14:25'), ist(MON, '15:00')],
    ]);
  });

  it('stopping a paused session counts the pause; switch_task is one undo batch', async () => {
    env = trackingEnv(ist(MON, '11:00'));
    const a = env.task('A');
    const b = env.task('B');
    expectOk(await env.bus.run('start_session', { taskId: a }));
    env.at(ist(MON, '11:10'));
    expectOk(await env.bus.run('pause_session', {}));
    env.at(ist(MON, '11:30'));
    const sw = expectOk(await env.bus.run('switch_task', { taskId: b }));
    const old = env.allSessions().find((s) => s.id === sw.stoppedSessionId)!;
    expect(old).toMatchObject({ state: 'stopped', pausedMs: 20 * 60_000, endedAt: ist(MON, '11:30') });
    // undo the switch → A paused again, B gone
    expectOk(await env.bus.run('undo', {}));
    const after = env.allSessions();
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ taskId: a, state: 'paused' });
  });

  it('rejects invalid input and impossible transitions', async () => {
    env = trackingEnv(ist(MON, '10:00'));
    const none = await env.bus.run('start_session', {});
    expect(!none.ok && none.error).toMatchObject({ code: 'validation_error', field: 'taskId' });
    const missing = await env.bus.run('start_session', { taskId: 'nope' });
    expect(!missing.ok && missing.error.code).toBe('not_found');
    const pause = await env.bus.run('pause_session', {});
    expect(!pause.ok && pause.error.code).toBe('conflict');
    const resume = await env.bus.run('resume_session', {});
    expect(!resume.ok && resume.error.code).toBe('conflict');
    const stop = await env.bus.run('stop_session', {});
    expect(!stop.ok && stop.error.code).toBe('conflict');
  });

  it('labelled sessions (plan block without a task) and undo of start', async () => {
    env = trackingEnv(ist(MON, '09:00'));
    const out = expectOk(
      await env.bus.run('start_session', { projectId: env.project('Career'), label: 'Job hunt' }),
    );
    expect(out.session.label).toBe('Job hunt');
    expect(env.platform.trayTitle).toBe('▶ Job hunt 0:00');
    expectOk(await env.bus.run('undo', {}));
    expect(env.allSessions()).toHaveLength(0);
  });

  it('skip_current_block stops the timer without completing and names the next block', async () => {
    env = trackingEnv(ist(MON, '10:00'));
    const t = env.task('Applications');
    env.block({ title: 'Job hunt', start: ist(MON, '09:00'), end: ist(MON, '12:00'), project: 'Career' });
    env.block({
      title: 'Interview prep',
      start: ist(MON, '12:00'),
      end: ist(MON, '13:00'),
      project: 'Career',
    });
    expectOk(await env.bus.run('start_session', { taskId: t }));
    env.at(ist(MON, '10:30'));
    const out = expectOk(await env.bus.run('skip_current_block', {}));
    expect(out.skippedBlock?.title).toBe('Job hunt');
    expect(out.nextBlock?.title).toBe('Interview prep');
    expect(env.allSessions()[0]?.state).toBe('stopped');
    expect(env.platform.calls.some((c) => c.fn === 'notify')).toBe(true);
  });
});
