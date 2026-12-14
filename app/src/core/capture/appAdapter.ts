/**
 * Thin adapter between the capture module (this folder, moved unchanged from worktree/capture) and the
 * app's command bus, job queue and AI layer. Electron bindings live in `electron/capture/adapters.ts`.
 *
 * Bridged here:
 * - `RunCommand`: the module sends SPEC snake_case inputs (`duration_ms`, `original_name`, `preview_path`);
 *   app commands take camelCase → keys are camelized before `bus.runRaw`.
 * - `EnqueueJob`: a direct insert into the `jobs` infrastructure table plus a runner kick (outside a command;
 *   inside a command use `ctx.enqueueJob`).
 * - Errors: the AI module's typed errors (`classifyError`) → the capture worker's `NeedsKeyError`,
 *   `CapReachedError`, `RetryableError`, `FatalError`.
 * - Job outcome: the worker returns a `ProcessOutcome`; the app's job runner expects a resolved promise or
 *   a thrown `RetryJobError` / `PermanentJobError`.
 *
 * Not wired yet (inbox/AI domain): the `inbox.process` worker file, `InboxPort` via internal commands,
 * `capture_*` commands, the hotkeys service and the Electron window factory.
 */
import type { CommandBus } from '../bus/bus';
import type { Db } from '../db/client';
import { camelizeKeys } from '../adapters/case';
import { classifyError as classifyAiError } from '../ai/errors';
import { PermanentJobError, RetryJobError } from '../jobs/define';
import { enqueueJob } from '../jobs/queue';
import { CapReachedError, FatalError, NeedsKeyError, RetryableError } from './errors';
import type { ProcessOutcome } from './processing/worker';
import type { Actor, CommandResult, EnqueueJob, RunCommand } from './types';

export function captureRunCommandViaBus(bus: CommandBus): RunCommand {
  return async <O>(name: string, input: unknown, opts?: { actor?: Actor }) =>
    (await bus.runRaw(name, camelizeKeys(input), { actor: opts?.actor ?? 'user' })) as CommandResult<O>;
}

export function captureEnqueueJob(db: Db, kick?: () => void): EnqueueJob {
  return async (job) => {
    const id = enqueueJob(db, { type: job.type, payload: job.payload, runAfter: job.runAfter });
    kick?.();
    return id;
  };
}

/**
 * Wrap an AI call (transcribe / vision / extract) so its errors become the capture worker's error types.
 * `needs_key` keeps the provider from the AI error (transcription always needs OpenAI, DECISIONS §3).
 */
export async function withCaptureErrors<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const c = classifyAiError(e);
    switch (c.kind) {
      case 'needs_key': {
        const provider = (e as { provider?: 'openai' | 'anthropic' }).provider ?? 'openai';
        throw new NeedsKeyError(provider);
      }
      case 'cap_reached':
        throw new CapReachedError();
      case 'retryable':
        throw new RetryableError(c.message, c.retryAfterMs, { cause: e });
      default:
        throw new FatalError(c.message, { cause: e });
    }
  }
}

/**
 * Translate the worker's `ProcessOutcome` into the app job runner's contract. `retry` → `RetryJobError`
 * at the worker's delay; `failed` → `PermanentJobError` (the item is already marked failed). Everything
 * else completes the job. Note: `countsAttempt: false` (offline) cannot be expressed; the app runner
 * counts every attempt, so give the worker a generous `maxAttempts`.
 */
export function settleInboxOutcome(outcome: ProcessOutcome): void {
  if (outcome.status === 'retry') throw new RetryJobError(outcome.error, outcome.delayMs);
  if (outcome.status === 'failed') throw new PermanentJobError(outcome.error);
}
