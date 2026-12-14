import { fromZonedTime } from 'date-fns-tz';
import type { ActivityInterval, Checkin, PlanBlock, Project, Session, Task, Goal } from '@core/logic/types';

export const IST = 'Asia/Kolkata';
export const LON = 'Europe/London';

/** Local wall time → UTC ISO. `at(IST, '2026-12-14 09:00')` */
export function at(tz: string, local: string): string {
  return fromZonedTime(local.length === 16 ? `${local}:00` : local, tz).toISOString();
}
export const ist = (local: string) => at(IST, local);
export const lon = (local: string) => at(LON, local);

export function iv(
  id: string,
  start: string,
  end: string,
  extra: Partial<ActivityInterval> = {},
): ActivityInterval {
  return {
    id,
    start_at: start,
    end_at: end,
    project_id: 'p_career',
    task_id: null,
    label: null,
    source: 'confirmed',
    is_work: true,
    ...extra,
  };
}

export function blk(id: string, start: string, end: string, extra: Partial<PlanBlock> = {}): PlanBlock {
  return {
    id,
    title: id,
    start_at: start,
    end_at: end,
    project_id: 'p_career',
    task_id: null,
    kind: 'flexible',
    protected: false,
    ...extra,
  };
}

export function ck(
  id: string,
  due: string,
  ps: string,
  pe: string,
  status: Checkin['status'],
  extra: Partial<Checkin> = {},
): Checkin {
  return { id, due_at: due, period_start: ps, period_end: pe, status, ...extra };
}

export function task(id: string, extra: Partial<Task> = {}): Task {
  return {
    id,
    title: id,
    project_id: 'p_career',
    status: 'todo',
    created_at: '2026-12-01T00:00:00.000Z',
    ...extra,
  };
}

export function sess(id: string, start: string, end: string | null, extra: Partial<Session> = {}): Session {
  return {
    id,
    project_id: 'p_career',
    task_id: null,
    started_at: start,
    ended_at: end,
    paused_ms: 0,
    state: end ? 'stopped' : 'running',
    ...extra,
  };
}

export function goal(id: string, extra: Partial<Goal> = {}): Goal {
  return {
    id,
    title: id,
    project_id: 'p_career',
    kind: 'numeric',
    target_value: 10,
    current_value: 0,
    weekly_commit_minutes: 600,
    status: 'active',
    ...extra,
  };
}

export const PROJECTS: Project[] = [
  { id: 'p_career', name: 'Career', area: 'career' },
  { id: 'p_side', name: 'Side project', area: 'business' },
  { id: 'p_client', name: 'Client work', area: 'business' },
  { id: 'p_learning', name: 'Learning', area: 'business' },
  { id: 'p_personal', name: 'Personal', area: 'business' },
];
