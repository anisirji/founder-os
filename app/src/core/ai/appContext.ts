/**
 * Context builder fetchers over the app DB (SPEC §6.3): projects, accepted learned preferences, active goals
 * (with this week's recorded minutes), today's current plan blocks and the running session. No history:
 * the model retrieves that with tools (search_history, get_time_report).
 */
import { and, eq, gt, inArray, isNull, lt, ne } from 'drizzle-orm';
import type { Db } from '../db/client';
import { activityIntervals, goals, planBlocks, preferences, projects, sessions, tasks } from '../db/schema';
import { localDateOf, localDayRange, localWeekRange } from '../logic/time';
import { getPreference } from '../preferences/read';
import { createContextBuilder, type ContextBuilder, type ContextFetchers, type CtxBlock } from './context';

/** Preference keys that are app settings, not things the user taught the assistant. */
const SETTINGS_PREFIXES = [
  'ai.',
  'ui.',
  'system.',
  'mcp',
  'hotkeys',
  'inbox.',
  'google.',
  'checkin.',
  'profile.',
];

export function appContextFetchers(db: Db, now: () => Date = () => new Date()): ContextFetchers {
  const tz = () => getPreference(db, 'work.timezone');
  const projectRows = () => db.select().from(projects).where(isNull(projects.deletedAt)).all();
  const projectName = (id: string | null | undefined) =>
    id ? (projectRows().find((p) => p.id === id)?.name ?? null) : null;

  return {
    now,
    timezone: tz,
    getUserName: () => getPreference(db, 'profile.name') ?? '',
    getProjects: () =>
      projectRows()
        .filter((p) => !p.archived)
        .map((p) => ({ id: p.id, name: p.name, area: p.area })),
    getPreferences: () =>
      db
        .select()
        .from(preferences)
        .where(and(isNull(preferences.deletedAt), eq(preferences.accepted, true)))
        .all()
        .filter((p) => !SETTINGS_PREFIXES.some((s) => p.key.startsWith(s)) && p.key !== 'work.hours')
        .map((p) => ({ key: p.key, value: p.value })),
    getActiveGoals: () => {
      const rows = db
        .select()
        .from(goals)
        .where(and(isNull(goals.deletedAt), eq(goals.status, 'active')))
        .all();
      const week = localWeekRange(now().toISOString(), tz());
      const goalTasks = rows.length
        ? db
            .select({ id: tasks.id, goalId: tasks.goalId })
            .from(tasks)
            .where(
              and(
                isNull(tasks.deletedAt),
                inArray(
                  tasks.goalId,
                  rows.map((g) => g.id),
                ),
              ),
            )
            .all()
        : [];
      const effort = new Map<string, number>();
      if (goalTasks.length) {
        const ivs = db
          .select()
          .from(activityIntervals)
          .where(
            and(
              isNull(activityIntervals.deletedAt),
              inArray(
                activityIntervals.taskId,
                goalTasks.map((t) => t.id),
              ),
              lt(activityIntervals.startAt, week.end_at),
              gt(activityIntervals.endAt, week.start_at),
              ne(activityIntervals.source, 'unknown'),
            ),
          )
          .all();
        for (const iv of ivs) {
          const goalId = goalTasks.find((t) => t.id === iv.taskId)?.goalId;
          if (!goalId) continue;
          const s = Math.max(Date.parse(iv.startAt), Date.parse(week.start_at));
          const e = Math.min(Date.parse(iv.endAt), Date.parse(week.end_at));
          effort.set(goalId, (effort.get(goalId) ?? 0) + Math.max(0, Math.round((e - s) / 60_000)));
        }
      }
      return rows.map((g) => ({
        id: g.id,
        title: g.title,
        project: projectName(g.projectId),
        kind: g.kind,
        target_value: g.targetValue,
        current_value: g.currentValue,
        unit: g.unit,
        deadline: g.deadline,
        weekly_commit_minutes: g.weeklyCommitMinutes,
        effort_this_week_min: effort.get(g.id) ?? 0,
      }));
    },
    getTodayPlan: () => {
      const day = localDayRange(localDateOf(now().toISOString(), tz()), tz());
      return db
        .select()
        .from(planBlocks)
        .where(
          and(
            isNull(planBlocks.deletedAt),
            isNull(planBlocks.supersededBy),
            lt(planBlocks.startAt, day.end_at),
            gt(planBlocks.endAt, day.start_at),
          ),
        )
        .all()
        .map((b): CtxBlock => ({
          id: b.id,
          title: b.title,
          project: projectName(b.projectId),
          task_id: b.taskId,
          start_at: b.startAt,
          end_at: b.endAt,
          kind: b.kind,
          protected: b.protected,
        }));
    },
    getCurrentSession: () => {
      const s = db
        .select()
        .from(sessions)
        .where(and(isNull(sessions.deletedAt), inArray(sessions.state, ['running', 'paused'])))
        .get();
      if (!s) return null;
      const task = s.taskId ? db.select().from(tasks).where(eq(tasks.id, s.taskId)).get() : undefined;
      const end = s.state === 'paused' && s.pausedAt ? Date.parse(s.pausedAt) : now().getTime();
      const elapsed = Math.max(0, Math.round((end - Date.parse(s.startedAt) - s.pausedMs) / 60_000));
      return {
        id: s.id,
        task_id: s.taskId,
        task_title: task?.title ?? null,
        project: projectName(s.projectId ?? task?.projectId),
        started_at: s.startedAt,
        state: s.state === 'paused' ? 'paused' : 'running',
        elapsed_min: elapsed,
      };
    },
    getWorkingHours: () => {
      const h = getPreference(db, 'work.hours');
      return Object.entries(h)
        .map(([d, v]) => `${d} ${v ? `${v.start}-${v.end}` : 'off'}`)
        .join(', ');
    },
  };
}

export function appContextBuilder(db: Db, now?: () => Date): ContextBuilder {
  return createContextBuilder(appContextFetchers(db, now));
}
