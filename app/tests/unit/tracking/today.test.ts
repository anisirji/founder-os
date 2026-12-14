import { afterEach, describe, expect, it } from 'vitest';
import { MON, expectOk, ist, trackingEnv, type TrackingEnv } from './helpers';

let env: TrackingEnv;
afterEach(() => env?.close());

describe('get_today / get_reminder_context / get_current_session', () => {
  it('returns current and next blocks, max 3 outcomes and local stats so far', async () => {
    env = trackingEnv(ist(MON, '10:30'));
    const t1 = env.task('Fix Learning login', 'Learning', { priority: 1 });
    env.task('5 applications', 'Career', { dueAt: ist(MON, '18:00') });
    env.task('Due today too', 'Career', { dueAt: ist(MON, '19:00') });
    env.task('Also urgent', 'Side project', { priority: 1 });
    env.task('Someday', 'Career');
    env.block({ title: 'Job hunt', start: ist(MON, '10:00'), end: ist(MON, '11:00'), project: 'Career' });
    env.block({ title: 'Lunch', start: ist(MON, '11:00'), end: ist(MON, '11:30'), kind: 'break' });
    env.block({
      title: 'Interview prep',
      start: ist(MON, '11:30'),
      end: ist(MON, '12:00'),
      project: 'Career',
    });
    expectOk(await env.bus.run('start_session', { projectId: env.project('Career'), label: 'Job hunt' }));
    env.at(ist(MON, '10:45'));
    const out = expectOk(await env.bus.run('get_today', {}));
    expect(out.date).toBe(MON);
    expect(out.dayStart).toBe(ist(MON, '00:00'));
    expect(out.currentBlock?.title).toBe('Job hunt');
    expect(out.nextBlock).toMatchObject({ title: 'Interview prep', minutes: 30 });
    expect(out.outcomes).toHaveLength(3);
    expect(out.outcomes[0]).toMatchObject({ id: t1, done: false });
    expect(out.outcomes.map((o) => o.title)).not.toContain('Someday');
    // 10:30–10:45 recorded on the Career block (planned 10:00–10:45 so far)
    expect(out.stats.coverage).toBeCloseTo(15 / 45);
    expect(out.stats.planMatch).toBe(1);
    expect(out.stats.careerShare).toBe(1);
    expect(out.stats.untrackedMin).toBe(30);
  });

  it('reminder context marks fixed blocks locked; unknown block is not_found', async () => {
    env = trackingEnv(ist(MON, '10:30'));
    const a = env.block({
      title: 'Client call',
      start: ist(MON, '11:00'),
      end: ist(MON, '12:00'),
      kind: 'fixed',
      project: 'Learning',
    });
    const b = env.block({
      title: 'Follow-ups',
      start: ist(MON, '12:00'),
      end: ist(MON, '12:30'),
      project: 'Career',
    });
    const out = expectOk(await env.bus.run('get_reminder_context', { blockId: a, nextBlockId: b }));
    expect(out.block).toMatchObject({ title: 'Client call', locked: true, projectName: 'Learning' });
    expect(out.next).toMatchObject({ title: 'Follow-ups', locked: false });
    const missing = await env.bus.run('get_reminder_context', { blockId: 'nope' });
    expect(!missing.ok && missing.error.code).toBe('not_found');
  });

  it('get_current_session is null when idle and reports pauses', async () => {
    env = trackingEnv(ist(MON, '10:00'));
    expect(expectOk(await env.bus.run('get_current_session', {})).session).toBeNull();
    const t = env.task('Prep', 'Career', { estimateMin: 60, doneWhen: '2 mock answers' });
    expectOk(await env.bus.run('start_session', { taskId: t }));
    env.at(ist(MON, '10:20'));
    expectOk(await env.bus.run('pause_session', {}));
    env.at(ist(MON, '10:30'));
    const cur = expectOk(await env.bus.run('get_current_session', {})).session!;
    expect(cur).toMatchObject({
      state: 'paused',
      elapsedSec: 1200,
      estimateMin: 60,
      doneWhen: '2 mock answers',
      projectName: 'Career',
    });
  });
});
