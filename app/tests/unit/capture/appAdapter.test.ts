import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineCommand } from '@core/bus/types';
import { jobs } from '@core/db/schema';
import { NeedsKeyError as AiNeedsKeyError, AutoCapReachedError } from '@core/ai';
import {
  captureEnqueueJob,
  captureRunCommandViaBus,
  settleInboxOutcome,
  withCaptureErrors,
} from '@core/capture/appAdapter';
import { CapReachedError, FatalError, NeedsKeyError } from '@core/capture/errors';
import { PermanentJobError, RetryJobError } from '@core/jobs/define';
import { createTestEnv, expectOk } from '../../helpers/db';

const echo = defineCommand({
  name: 'test_capture_echo',
  description: 'Echo the input (test only).',
  input: z.object({ text: z.string(), durationMs: z.number().optional() }),
  output: z.object({ text: z.string(), durationMs: z.number().optional(), actor: z.string() }),
  mutates: false,
  run: (ctx, input) => ({ ...input, actor: ctx.actor }),
});

describe('capture app adapter', () => {
  it('runs commands through the bus with camelCase input', async () => {
    const env = createTestEnv({ extraCommands: [echo] });
    const run = captureRunCommandViaBus(env.bus);
    const res = await run('test_capture_echo', { text: 'hi', duration_ms: 1200 }, { actor: 'system' });
    expect(expectOk(res)).toEqual({ text: 'hi', durationMs: 1200, actor: 'system' });
    env.close();
  });

  it('enqueues jobs and kicks the runner', async () => {
    const env = createTestEnv();
    let kicked = 0;
    const id = await captureEnqueueJob(
      env.db,
      () => kicked++,
    )({ type: 'inbox.process', payload: { inboxItemId: 'x', auto: true } });
    expect(kicked).toBe(1);
    expect(
      env.db
        .select()
        .from(jobs)
        .all()
        .map((j) => j.id),
    ).toEqual([id]);
    env.close();
  });

  it('maps AI errors to capture errors', async () => {
    await expect(
      withCaptureErrors(() => Promise.reject(new AiNeedsKeyError('openai'))),
    ).rejects.toBeInstanceOf(NeedsKeyError);
    await expect(withCaptureErrors(() => Promise.reject(new AutoCapReachedError(50)))).rejects.toBeInstanceOf(
      CapReachedError,
    );
    await expect(withCaptureErrors(() => Promise.reject(new Error('boom')))).rejects.toBeInstanceOf(
      FatalError,
    );
    await expect(withCaptureErrors(() => Promise.resolve(3))).resolves.toBe(3);
  });

  it('maps worker outcomes to the job runner contract', () => {
    expect(() =>
      settleInboxOutcome({ status: 'retry', delayMs: 5000, error: 'x', countsAttempt: true }),
    ).toThrow(RetryJobError);
    expect(() => settleInboxOutcome({ status: 'failed', error: 'x' })).toThrow(PermanentJobError);
    expect(() => settleInboxOutcome({ status: 'done', itemStatus: 'ready', extracted: true })).not.toThrow();
    expect(() => settleInboxOutcome({ status: 'needs_key', message: 'k' })).not.toThrow();
  });
});
