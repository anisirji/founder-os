import type { z } from 'zod';
import type { CommandBus } from '../bus/bus';
import type { Db } from '../db/client';
import type { Job } from '../db/schema';

export interface WorkerCtx {
  /** Command bus. Workers write ONLY through commands (default actor: 'system'). */
  bus: CommandBus;
  /** Read-only use. */
  db: Db;
  job: Job;
  now: Date;
  /** 1-based attempt number for this run. */
  attempt: number;
}

export interface WorkerDef<T extends string = string, P extends z.ZodType = z.ZodType> {
  /** Job type; MUST equal the file name (`<type>.worker.ts`). Convention: `<domain>.<verb>`, e.g. `inbox.transcribe`. */
  type: T;
  payload: P;
  /** Attempts before the job is marked failed (default 6). */
  maxAttempts?: number;
  /** First retry delay; doubles each attempt (default 30 s). */
  baseDelayMs?: number;
  /** Backoff ceiling (default 1 h). */
  maxDelayMs?: number;
  run(payload: z.output<P>, ctx: WorkerCtx): Promise<void>;
}

export type AnyWorker = WorkerDef<string, z.ZodType>;

export function defineWorker<const T extends string, P extends z.ZodType>(
  def: WorkerDef<T, P>,
): WorkerDef<T, P> {
  return def;
}

/** Throw to fail a job immediately without further retries. */
export class PermanentJobError extends Error {
  override name = 'PermanentJobError';
}

/** Throw to retry at a specific time instead of the backoff schedule (e.g. offline, rate limit). */
export class RetryJobError extends Error {
  override name = 'RetryJobError';
  constructor(
    message: string,
    public readonly retryAfterMs: number,
  ) {
    super(message);
  }
}

export function backoffMs(worker: Pick<AnyWorker, 'baseDelayMs' | 'maxDelayMs'>, attempts: number): number {
  const base = worker.baseDelayMs ?? 30_000;
  const max = worker.maxDelayMs ?? 3_600_000;
  return Math.min(max, base * 2 ** Math.max(0, attempts - 1));
}
