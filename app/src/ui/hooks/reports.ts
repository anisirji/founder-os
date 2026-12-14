import type { CommandName } from '@shared/commands';
import type { CommandResult } from '@shared/result';
import { useCommandQuery } from '../lib/query';

/** Tables the report commands read (refetch when any of them changes). */
export const REPORT_ENTITIES = [
  'plan_blocks',
  'activity_intervals',
  'checkins',
  'projects',
  'tasks',
  'goals',
  'goal_progress',
  'goal_indicators',
  'sessions',
  'reviews',
  'preferences',
];

export function useTimeReport(period: 'day' | 'week', date?: string) {
  return useCommandQuery(
    'get_time_report',
    { period, ...(date ? { date } : {}) },
    { entities: REPORT_ENTITIES },
  );
}

export function useWeekReview(period: 'day' | 'week', start?: string) {
  return useCommandQuery(
    'get_week_review',
    { period, ...(start ? { start } : {}) },
    { entities: REPORT_ENTITIES },
  );
}

export function useGoalReport(goalId?: string) {
  return useCommandQuery('get_goal_report', goalId ? { goalId } : {}, { entities: REPORT_ENTITIES });
}

export function useSearchHistory(query: string) {
  return useCommandQuery('search_history', { query }, { enabled: query.trim().length > 1 });
}

/**
 * Run a command owned by another domain by NAME (PHASE2 contract), without compile-time typing — e.g.
 * `narrate_review` (AI domain) or `apply_schedule` (plan domain). Resolves with the raw result, never throws
 * for command errors; `unknown_command` means that domain has not shipped it yet.
 */
export function runByName(name: string, input: unknown): Promise<CommandResult<unknown>> {
  return window.ani.run(name as CommandName, input as never) as Promise<CommandResult<unknown>>;
}
