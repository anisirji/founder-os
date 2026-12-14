/**
 * Drizzle rows (camelCase) → `@core/logic` input rows (SPEC snake_case).
 * The pure logic library takes SPEC column names; these mappers sit at that boundary.
 */
import type {
  ActivityInterval as DbInterval,
  Goal as DbGoal,
  GoalIndicator as DbIndicator,
  GoalProgress as DbProgress,
  Task as DbTask,
} from '../db/schema';
import type * as L from '../logic';

export const toLogicGoal = (g: DbGoal): L.Goal => ({
  id: g.id,
  title: g.title,
  project_id: g.projectId,
  kind: g.kind,
  target_value: g.targetValue,
  current_value: g.currentValue,
  unit: g.unit,
  deadline: g.deadline,
  weekly_commit_minutes: g.weeklyCommitMinutes,
  status: g.status,
  deleted_at: g.deletedAt,
});

export const toLogicIndicator = (i: DbIndicator): L.GoalIndicator => ({
  id: i.id,
  goal_id: i.goalId,
  name: i.name,
  weekly_target: i.weeklyTarget ?? 0,
  deleted_at: i.deletedAt,
});

export const toLogicProgress = (p: DbProgress): L.GoalProgress => ({
  id: p.id,
  goal_id: p.goalId,
  date: p.date,
  value_delta: p.valueDelta,
  note: p.note,
  evidence_ref: p.evidenceRef,
  indicator_id: p.indicatorId,
  deleted_at: p.deletedAt,
});

export const toLogicTask = (t: DbTask): L.Task => ({
  id: t.id,
  title: t.title,
  project_id: t.projectId,
  goal_id: t.goalId,
  estimate_min: t.estimateMin,
  priority: t.priority,
  due_at: t.dueAt,
  // `parked` is an app-only status (DECISIONS §16); the logic library never treats it as eligible.
  status: t.status as L.Task['status'],
  created_at: t.createdAt,
  completed_at: t.completedAt,
  blocked: t.blocked,
  deleted_at: t.deletedAt,
});

export const toLogicInterval = (i: DbInterval): L.ActivityInterval => ({
  id: i.id,
  start_at: i.startAt,
  end_at: i.endAt,
  project_id: i.projectId,
  task_id: i.taskId,
  label: i.label,
  source: i.source,
  is_work: i.isWork,
  checkin_id: i.checkinId,
  session_id: i.sessionId,
  deleted_at: i.deletedAt,
});
