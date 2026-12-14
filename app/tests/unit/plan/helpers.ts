import { asc, eq, isNull } from 'drizzle-orm';
import { changeLog, planBlocks, planRevisions, projects, tasks } from '@core/db/schema';
import { newId } from '@core/db/ids';
import type { TestEnv } from '../../helpers/db';

/** Local Asia/Kolkata wall time on a date → UTC ISO (IST = UTC+05:30, no DST). */
export const ist = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  const ms = Date.parse(`${date}T00:00:00.000Z`) + ((h ?? 0) * 60 + (m ?? 0) - 330) * 60_000;
  return new Date(ms).toISOString();
};

export function projectId(env: TestEnv, name: string): string {
  const row = env.db
    .select()
    .from(projects)
    .all()
    .find((p) => p.name === name);
  if (!row) throw new Error(`no project ${name}`);
  return row.id;
}

export function insertTask(env: TestEnv, title: string, projectName = 'Career'): string {
  const id = newId();
  const now = new Date().toISOString();
  env.db
    .insert(tasks)
    .values({
      id,
      createdAt: now,
      updatedAt: now,
      title,
      projectId: projectId(env, projectName),
      status: 'todo',
    })
    .run();
  return id;
}

export const allBlocks = (env: TestEnv) => env.db.select().from(planBlocks).orderBy(asc(planBlocks.id)).all();
export const currentBlocks = (env: TestEnv) => allBlocks(env).filter((b) => !b.deletedAt && !b.supersededBy);
export const revisions = (env: TestEnv) =>
  env.db.select().from(planRevisions).orderBy(asc(planRevisions.id)).all();
export const changeCount = (env: TestEnv) => env.db.select().from(changeLog).all().length;
export const liveRevisions = (env: TestEnv) =>
  env.db.select().from(planRevisions).where(isNull(planRevisions.deletedAt)).all();
export const blockById = (env: TestEnv, id: string) =>
  env.db.select().from(planBlocks).where(eq(planBlocks.id, id)).get();
