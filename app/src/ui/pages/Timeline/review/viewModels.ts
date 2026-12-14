/** Maps report command outputs to the props of the reports kit (src/ui/components/reports). */
import type { CommandOutput } from '@shared/commands';
import type {
  DayCoverage,
  DayPlanVsRecorded,
  DeviationEvent,
  EvidenceRef,
  GoalEffortResult,
  HeadlineStats,
  ProjectDayTotals,
  ProjectMeta,
  WeekAllocation,
} from '../../../components/reports';
import { projectColor } from '../../../lib/projectRefs';

export type WeekReview = CommandOutput<'get_week_review'>;
type Report = WeekReview['report'];
type Day = Report['days'][number];

export const UNASSIGNED: ProjectMeta = {
  id: 'unassigned',
  name: 'Unassigned',
  area: 'business',
  color: 'var(--viz-muted)',
};

export function projectMetas(
  rows: Array<{ id: string; name: string; area: 'career' | 'business' }> | undefined,
): ProjectMeta[] {
  const list = (rows ?? []).map((p) => ({ id: p.id, name: p.name, area: p.area, color: projectColor(p) }));
  list.sort((a, b) => (a.area === b.area ? 0 : a.area === 'career' ? -1 : 1));
  return [...list, UNASSIGNED];
}

export const headline = (m: Report['metrics']): HeadlineStats => ({
  plan_match: m.plan_match?.value ?? null,
  coverage: m.tracking_coverage?.value ?? null,
  career_share: m.career_share?.value ?? null,
  untracked_minutes: m.untracked_min,
});

export const plannedVsRecorded = (days: Day[]): DayPlanVsRecorded[] =>
  days.map((d) => ({
    date: d.date,
    planned_by_project: d.planned_by_project,
    recorded_by_project: d.recorded_by_project,
    planned_minutes: d.metrics.planned_work_min,
    recorded_minutes: d.metrics.recorded_work_min,
    untracked_minutes: d.metrics.untracked_min,
    evidence: { block_ids: d.evidence.block_ids, interval_ids: d.evidence.interval_ids },
  }));

export const coverageDays = (days: Day[]): DayCoverage[] =>
  days.map((d) => ({
    date: d.date,
    planned_minutes: d.metrics.planned_work_min,
    coverage: d.metrics.tracking_coverage?.value ?? null,
    plan_match: d.metrics.plan_match?.value ?? null,
    evidence: { block_ids: d.evidence.block_ids, interval_ids: d.evidence.interval_ids },
  }));

export const allocation = (rows: WeekReview['allocation']): WeekAllocation[] =>
  rows.map((a) => ({
    week_start: a.week_start,
    career_minutes: a.career_minutes,
    business_minutes: a.business_minutes,
    career_share: a.career_share,
    evidence: { interval_ids: a.interval_ids },
  }));

export const goalResults = (rows: WeekReview['goals']): GoalEffortResult[] =>
  rows.map((g) => ({
    goal_id: g.goal_id,
    title: g.title,
    project_id: g.project_id,
    status: g.status,
    effort_minutes: g.effort_min,
    weekly_commit_minutes: g.weekly_commit_minutes,
    deadline: g.deadline,
    result:
      g.kind === 'numeric'
        ? {
            kind: 'numeric',
            current_value: g.result.current ?? 0,
            target_value: g.result.target ?? 0,
            unit: g.unit,
          }
        : {
            kind: 'binary',
            done: g.result.done,
            indicators: g.result.indicators.map((i) => ({
              indicator_id: i.indicator_id,
              name: i.name,
              count: i.actual,
              weekly_target: i.weekly_target,
            })),
          },
    evidence: {
      interval_ids: [...g.via_task_interval_ids, ...g.via_project_interval_ids],
      progress_ids: g.result.progress_ids,
    },
  }));

export const deviations = (rows: Report['deviations']): DeviationEvent[] =>
  rows.map((d) => {
    const evidence: EvidenceRef[] = [{ type: 'block', id: d.block_id, label: d.planned.title }];
    if (d.checkin_id) evidence.push({ type: 'checkin', id: d.checkin_id, label: 'check-in' });
    for (const id of d.interval_ids.slice(0, 3)) evidence.push({ type: 'interval', id });
    const top = d.recorded[0];
    return {
      id: d.id,
      start_at: d.start_at,
      end_at: d.end_at,
      minutes: d.minutes,
      planned_project_id: d.planned.project_id,
      planned_title: d.planned.title,
      recorded_project_id: top?.project_id ?? null,
      recorded_label: top?.label ?? null,
      reason: d.reason,
      evidence,
    };
  });

export const projectTotals = (r: Report): ProjectDayTotals[] => {
  const ids = new Set([...Object.keys(r.planned_by_project), ...Object.keys(r.recorded_by_project)]);
  return [...ids].map((id) => ({
    project_id: id,
    planned_minutes: r.planned_by_project[id] ?? 0,
    recorded_minutes: r.recorded_by_project[id] ?? 0,
  }));
};
