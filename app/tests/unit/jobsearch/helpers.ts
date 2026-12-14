import type { Actor } from '@shared/result';
import { createTestEnv, expectOk, type TestEnv } from '../../helpers/db';

export { createTestEnv, expectOk };
export type { TestEnv };

/** Monday 14 Dec 2026, 09:00 Asia/Kolkata. */
export const MONDAY_0900_IST = new Date('2026-12-14T03:30:00.000Z');

/** Run a command (any actor) and unwrap it (loosely typed: tests read many output shapes). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function run<T = any>(
  env: TestEnv,
  name: string,
  input: unknown,
  actor: Actor = 'user',
): Promise<T> {
  return expectOk(await env.bus.runRaw(name, input, { actor })) as T;
}

export async function fail(env: TestEnv, name: string, input: unknown, actor: Actor = 'user') {
  const res = await env.bus.runRaw(name, input, { actor });
  if (res.ok) throw new Error(`Expected ${name} to fail, got ${JSON.stringify(res.data).slice(0, 300)}`);
  return res.error;
}

export async function undo(env: TestEnv) {
  return expectOk(await env.bus.run('undo', {}));
}

export function newEnv() {
  return createTestEnv({ now: MONDAY_0900_IST });
}

/** Opportunity + application in stage `saved` (an agent's flow). */
export async function savedApplication(
  env: TestEnv,
  over: Record<string, unknown> = {},
  actor: Actor = 'user',
): Promise<{ opportunityId: string; applicationId: string }> {
  const o = await run(
    env,
    'upsert_job_opportunity',
    {
      company: 'Acme',
      role: 'Backend engineer',
      url: 'https://boards.greenhouse.io/acme/jobs/4012345',
      remoteMode: 'remote',
      locationEligibility: 'eligible',
      roleFamily: 'backend',
      compensation: { min: 3_000_000, max: 4_000_000, currency: 'INR', period: 'year', basis: 'fixed' },
      ...over,
    },
    actor,
  );
  const a = await run(env, 'create_job_application', { opportunityId: o.opportunity.id }, actor);
  return { opportunityId: o.opportunity.id, applicationId: a.id };
}
