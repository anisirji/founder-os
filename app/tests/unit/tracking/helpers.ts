import { and, asc, eq, isNull } from 'drizzle-orm';
import { createTestEnv, expectOk, type TestEnv } from '../../helpers/db';
import { newId } from '@core/db/ids';
import { activityIntervals, checkins, planBlocks, projects, sessions, tasks } from '@core/db/schema';
import { createScheduler } from '@core/scheduler/scheduler';

export { expectOk };

/** IST wall time on a date → UTC ISO. `ist('2026-12-14', '10:00')` = 04:30Z. */
export function ist(date: string, hhmm: string): string {
  return new Date(`${date}T${hhmm}:00+05:30`).toISOString();
}

export const MON = '2026-12-14';
export const SUN = '2026-12-13';

export interface TrackingEnv extends TestEnv {
  at(iso: string): void;
  project(name: string): string;
  /** Inserts a task row directly (tasks commands belong to another domain). */
  task(title: string, projectName?: string, extra?: Partial<typeof tasks.$inferInsert>): string;
  /** Inserts a current plan block directly (plan commands belong to another domain). */
  block(b: {
    title: string;
    start: string;
    end: string;
    kind?: 'fixed' | 'flexible' | 'break' | 'meeting';
    project?: string;
    taskId?: string;
    protected?: boolean;
  }): string;
  intervals(): (typeof activityIntervals.$inferSelect)[];
  allCheckins(): (typeof checkins.$inferSelect)[];
  allSessions(): (typeof sessions.$inferSelect)[];
  scheduler(idle?: () => number): ReturnType<typeof createScheduler>;
}

export function trackingEnv(now = ist(MON, '09:00')): TrackingEnv {
  const env = createTestEnv({ now: new Date(now) });
  const ts = new Date(now).toISOString();
  const projectIds = new Map(
    env.db
      .select()
      .from(projects)
      .all()
      .map((p) => [p.name, p.id]),
  );
  return Object.assign(env, {
    at(iso: string) {
      env.clock.now = new Date(iso);
    },
    project(name: string) {
      const id = projectIds.get(name);
      if (!id) throw new Error(`no project ${name}`);
      return id;
    },
    task(title: string, projectName = 'Career', extra: Partial<typeof tasks.$inferInsert> = {}) {
      const id = newId();
      env.db
        .insert(tasks)
        .values({
          id,
          createdAt: ts,
          updatedAt: ts,
          title,
          projectId: projectIds.get(projectName) ?? null,
          status: 'todo',
          ...extra,
        })
        .run();
      return id;
    },
    block(b: Parameters<TrackingEnv['block']>[0]) {
      const id = newId();
      env.db
        .insert(planBlocks)
        .values({
          id,
          createdAt: ts,
          updatedAt: ts,
          title: b.title,
          startAt: b.start,
          endAt: b.end,
          kind: b.kind ?? 'flexible',
          protected: b.protected ?? false,
          projectId: b.project ? projectIds.get(b.project)! : null,
          taskId: b.taskId ?? null,
        })
        .run();
      return id;
    },
    intervals() {
      return env.db
        .select()
        .from(activityIntervals)
        .where(isNull(activityIntervals.deletedAt))
        .orderBy(asc(activityIntervals.startAt))
        .all();
    },
    allCheckins() {
      return env.db
        .select()
        .from(checkins)
        .where(isNull(checkins.deletedAt))
        .orderBy(asc(checkins.dueAt))
        .all();
    },
    allSessions() {
      return env.db
        .select()
        .from(sessions)
        .where(and(isNull(sessions.deletedAt)))
        .orderBy(asc(sessions.startedAt))
        .all();
    },
    scheduler(idle?: () => number) {
      return createScheduler({
        db: env.db,
        bus: env.bus,
        now: () => env.clock.now,
        ...(idle ? { idleSeconds: idle } : {}),
        log: () => {},
      });
    },
  });
}

export const byStatus = <T extends { status: string }>(rows: T[], s: string): T[] =>
  rows.filter((r) => r.status === s);
export { eq };
