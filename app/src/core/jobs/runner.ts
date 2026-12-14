import { eq } from 'drizzle-orm';
import type { CommandBus } from '../bus/bus';
import type { Db } from '../db/client';
import { jobs, type Job } from '../db/schema';
import { toIso } from '../db/ids';
import type { EventHub } from '../events';
import { backoffMs, PermanentJobError, RetryJobError, type AnyWorker } from './define';
import { nextDueJob } from './queue';
import { discoverWorkers } from './registry';

export interface JobRunner {
  start(): void;
  stop(): Promise<void>;
  /** Process due jobs now (also called by the poll timer). Resolves when the queue is drained of due jobs. */
  tick(): Promise<number>;
  /** Wake up soon (e.g. after enqueue). */
  kick(): void;
}

export interface JobRunnerOptions {
  db: Db;
  bus: CommandBus;
  events?: EventHub;
  workers?: AnyWorker[];
  pollMs?: number;
  clock?: () => Date;
  log?: (msg: string, err?: unknown) => void;
}

/**
 * Persistent job runner. One job at a time, in run_after order. State lives in the `jobs` table,
 * so restarts lose nothing: jobs stuck in `running` (crash) are re-queued on start.
 */
export function createJobRunner(opts: JobRunnerOptions): JobRunner {
  const { db, bus } = opts;
  const clock = opts.clock ?? (() => new Date());
  const log = opts.log ?? ((m, e) => console.error(`[jobs] ${m}`, e ?? ''));
  const workers = new Map((opts.workers ?? discoverWorkers()).map((w) => [w.type, w]));
  let timer: NodeJS.Timeout | undefined;
  let kickTimer: NodeJS.Timeout | undefined;
  let running: Promise<number> | undefined;
  let stopped = true;
  let unsub: (() => void) | undefined;

  const setJob = (id: string, patch: Partial<Job>) =>
    db
      .update(jobs)
      .set({ ...patch, updatedAt: toIso(clock()) })
      .where(eq(jobs.id, id))
      .run();

  async function runOne(job: Job): Promise<void> {
    const attempt = job.attempts + 1;
    setJob(job.id, { status: 'running', attempts: attempt });
    const worker = workers.get(job.type);
    const emit = (status: string) =>
      opts.events?.emit('jobs:updated', { id: job.id, type: job.type, status });
    try {
      if (!worker) throw new PermanentJobError(`No worker registered for job type "${job.type}"`);
      const parsed = worker.payload.safeParse(job.payload);
      if (!parsed.success) throw new PermanentJobError(`Invalid payload: ${parsed.error.message}`);
      await worker.run(parsed.data, { bus, db, job: { ...job, attempts: attempt }, now: clock(), attempt });
      setJob(job.id, { status: 'done', lastError: null });
      emit('done');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const max = worker?.maxAttempts ?? 6;
      if (err instanceof PermanentJobError || attempt >= max) {
        setJob(job.id, { status: 'failed', lastError: message });
        emit('failed');
        log(`job ${job.type} ${job.id} failed permanently: ${message}`);
      } else {
        const delay = err instanceof RetryJobError ? err.retryAfterMs : backoffMs(worker ?? {}, attempt);
        setJob(job.id, {
          status: 'queued',
          lastError: message,
          runAfter: toIso(new Date(clock().getTime() + delay)),
        });
        emit('queued');
      }
    }
  }

  async function drain(): Promise<number> {
    let n = 0;
    for (;;) {
      const job = nextDueJob(db, clock());
      if (!job) return n;
      await runOne(job);
      n++;
    }
  }

  const runner: JobRunner = {
    tick() {
      if (!running) running = drain().finally(() => (running = undefined));
      return running;
    },
    kick() {
      if (stopped || kickTimer) return;
      kickTimer = setTimeout(() => {
        kickTimer = undefined;
        if (!stopped) void runner.tick();
      }, 0);
    },
    start() {
      if (!stopped) return;
      stopped = false;
      // crash recovery: anything left "running" goes back to the queue
      db.update(jobs).set({ status: 'queued' }).where(eq(jobs.status, 'running')).run();
      unsub = opts.events?.on('jobs:updated', (e) => {
        if (e.status === 'queued') runner.kick();
      });
      timer = setInterval(() => void runner.tick(), opts.pollMs ?? 15_000);
      runner.kick();
    },
    async stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      if (kickTimer) clearTimeout(kickTimer);
      kickTimer = undefined;
      unsub?.();
      if (running) await running;
    },
  };
  return runner;
}
