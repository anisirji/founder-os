import type { CommandInput } from '@shared/commands';
import { useCommandMutation, useCommandQuery } from '../lib/query';

/** Current plan (and optionally superseded / removed versions) for `days` local days from `date`. */
export function useDayPlan(input: CommandInput<'get_day_plan'>, opts: { enabled?: boolean } = {}) {
  return useCommandQuery('get_day_plan', input, {
    entities: ['plan_blocks', 'projects', 'preferences'],
    ...opts,
  });
}

/** Recorded activity for a UTC range (tracking domain's `list_activity`, incl. the live timer part). */
export function useRecordedIntervals(range: { from: string; to: string } | null, withChanges = false) {
  return useCommandQuery(
    'list_activity',
    {
      from: range?.from ?? '1970-01-01T00:00:00.000Z',
      to: range?.to ?? '1970-01-01T00:00:00.000Z',
      withChanges,
    },
    { entities: ['activity_intervals', 'checkins', 'sessions'], enabled: !!range },
  );
}

export function useBlockHistory(id: string | null) {
  return useCommandQuery(
    'get_block_history',
    { id: id ?? '' },
    { entities: ['plan_blocks', 'plan_revisions'], enabled: !!id },
  );
}

export function useDayTemplates() {
  return useCommandQuery('list_day_templates', {}, { entities: ['day_templates'] });
}

export function useProjectMap() {
  return useCommandQuery('list_project_map', {}, { entities: ['project_map'] });
}

export const useCreateBlock = () => useCommandMutation('create_block');
export const useSetDayTemplate = () => useCommandMutation('set_day_template');
export const useSetProjectMap = () => useCommandMutation('set_project_map');
