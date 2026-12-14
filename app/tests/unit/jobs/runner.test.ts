import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineWorker, PermanentJobError } from '@core/jobs/define';
import { enqueueJob, getJob } from '@core/jobs/queue';
import { createJobRunner } from '@core/jobs/runner';
import { jobs } from '@core/db/schema';
import { createTestEnv, type TestEnv } from '../../helpers/db';

let env: TestEnv;
beforeEach(() => (env = createTestEnv()));
afterEach(() => env.close());

describe('job runner', () => {
  it('runs due jobs, retries with exponential backoff, then fails', async () => {
    let calls = 0;
    const flaky = defineWorker({
      type: 'test.flaky',
      payload: z.object({ n: z.number() }),
      maxAttempts: 3,
      baseDelayMs: 1000,
      async run() {
        calls++;
        throw new Error('offline');
      },
    });
    const runner = createJobRunner({
      db: env.db,
      bus: env.bus,
      workers: [flaky],
      clock: () => env.clock.now,
      log: () => {},
    });
    const id = enqueueJob(env.db, { type: 'test.flaky', payload: { n: 1 }, now: env.clock.now });

    await runner.tick();
    let job = getJob(env.db, id)!;
    expect(job).toMatchObject({ status: 'queued', attempts: 1, lastError: 'offline' });
    expect(new Date(job.runAfter).getTime() - env.clock.now.getTime()).toBe(1000);

    await runner.tick(); // not due yet
    expect(calls).toBe(1);

    env.clock.now = new Date(env.clock.now.getTime() + 1000);
    await runner.tick();
    job = getJob(env.db, id)!;
    expect(new Date(job.runAfter).getTime() - env.clock.now.getTime()).toBe(2000);

    env.clock.now = new Date(env.clock.now.getTime() + 2000);
    await runner.tick();
    expect(getJob(env.db, id)).toMatchObject({ status: 'failed', attempts: 3 });
  });

  it('completes jobs, writes through commands, and fails unknown types / permanent errors immediately', async () => {
    const ok = defineWorker({
      type: 'test.ok',
      payload: z.object({ name: z.string() }),
      async run(p, ctx) {
        const res = await ctx.bus.run('create_project', { name: p.name }, { actor: 'system' });
        if (!res.ok) throw new Error(res.error.message);
      },
    });
    const perm = defineWorker({
      type: 'test.perm',
      payload: z.unknown(),
      async run() {
        throw new PermanentJobError('bad input');
      },
    });
    const runner = createJobRunner({
      db: env.db,
      bus: env.bus,
      workers: [ok, perm],
      clock: () => env.clock.now,
      log: () => {},
    });
    const a = enqueueJob(env.db, { type: 'test.ok', payload: { name: 'From job' }, now: env.clock.now });
    const b = enqueueJob(env.db, { type: 'test.perm', payload: {}, now: env.clock.now });
    const c = enqueueJob(env.db, { type: 'test.missing', payload: {}, now: env.clock.now });
    expect(await runner.tick()).toBe(3);
    expect(getJob(env.db, a)?.status).toBe('done');
    expect(getJob(env.db, b)).toMatchObject({ status: 'failed', attempts: 1 });
    expect(getJob(env.db, c)).toMatchObject({ status: 'failed' });
  });

  it('re-queues jobs left running by a crash on start', async () => {
    const id = enqueueJob(env.db, {
      type: 'test.none',
      payload: null,
      runAfter: new Date('2100-01-01'),
      now: env.clock.now,
    });
    env.db.update(jobs).set({ status: 'running' }).where(eq(jobs.id, id)).run();
    const runner = createJobRunner({
      db: env.db,
      bus: env.bus,
      workers: [],
      clock: () => env.clock.now,
      log: () => {},
    });
    runner.start();
    await runner.stop();
    expect(getJob(env.db, id)?.status).toBe('queued');
  });

  it('commands can enqueue jobs inside their transaction', async () => {
    const { defineCommand } = await import('@core/bus/types');
    const { createBus } = await import('@core/bus/bus');
    const cmd = defineCommand({
      name: 'test_enqueue',
      description: '',
      input: z.object({}),
      output: z.object({ id: z.string() }),
      mutates: true,
      run: (ctx) => ({ id: ctx.enqueueJob('test.ok', { name: 'x' }) }),
    });
    const bus = createBus({ db: env.db, commands: [cmd], log: () => {} });
    const res = await bus.runRaw('test_enqueue', {});
    expect(res.ok).toBe(true);
    if (res.ok) expect(getJob(env.db, (res.data as { id: string }).id)?.status).toBe('queued');
  });
});
