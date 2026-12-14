import { activityIntervals, projects } from '@core/db/schema';
import { newId } from '@core/db/ids';
import { createTestEnv, expectOk, type TestEnv } from '../../helpers/db';

export { createTestEnv, expectOk };
export type { TestEnv };

/** Monday 14 Dec 2026, 09:00 Asia/Kolkata. */
export const MONDAY_0900_IST = new Date('2026-12-14T03:30:00.000Z');

export function projectId(env: TestEnv, name: string): string {
  const p = env.db
    .select()
    .from(projects)
    .all()
    .find((r) => r.name === name);
  if (!p) throw new Error(`no project ${name}`);
  return p.id;
}

export async function fail(env: TestEnv, name: string, input: unknown) {
  const res = await env.bus.run(name as never, input as never);
  if (res.ok) throw new Error(`Expected ${name} to fail`);
  return res.error;
}

export async function undo(env: TestEnv) {
  return expectOk(await env.bus.run('undo', {}));
}

/** Test fixture: a recorded interval inserted directly (activity commands belong to another domain). */
export function insertInterval(
  env: TestEnv,
  row: {
    startAt: string;
    endAt: string;
    projectId?: string | null;
    taskId?: string | null;
    source?: 'timer' | 'confirmed' | 'suggested' | 'unknown';
  },
) {
  const ts = new Date().toISOString();
  env.db
    .insert(activityIntervals)
    .values({
      id: newId(),
      createdAt: ts,
      updatedAt: ts,
      startAt: row.startAt,
      endAt: row.endAt,
      projectId: row.projectId ?? null,
      taskId: row.taskId ?? null,
      source: row.source ?? 'confirmed',
      isWork: true,
    })
    .run();
}
