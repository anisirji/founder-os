import type { CommandInput } from '@shared/commands';
import { useCommandMutation, useCommandQuery } from '../lib/query';

const GOAL_ENTITIES = [
  'goals',
  'goal_progress',
  'goal_indicators',
  'tasks',
  'activity_intervals',
  'preferences',
];

/** Goal cards: result, indicators this week, effort vs weekly commit, open tasks. */
export function useGoals(input: CommandInput<'list_goals'> = {}) {
  return useCommandQuery('list_goals', input, { entities: GOAL_ENTITIES });
}

export function useGoal(id: string | null) {
  return useCommandQuery('get_goal', { id: id ?? '' }, { entities: GOAL_ENTITIES, enabled: !!id });
}

export const useCreateGoal = () => useCommandMutation('create_goal');
export const useUpdateGoal = () => useCommandMutation('update_goal');
export const useSetGoalStatus = () => useCommandMutation('set_goal_status');
export const useLogGoalProgress = () => useCommandMutation('log_goal_progress');
export const useDeleteGoalProgress = () => useCommandMutation('delete_goal_progress');
export const useAddGoalIndicator = () => useCommandMutation('add_goal_indicator');
export const useDeleteGoalIndicator = () => useCommandMutation('delete_goal_indicator');

/* ---------------------------------------------------------------- trackers (DECISIONS §20) */

export function useJobApplications(input: CommandInput<'list_job_applications'> = {}) {
  return useCommandQuery('list_job_applications', input, { entities: ['job_applications'] });
}
export const useCreateJobApplication = () => useCommandMutation('create_job_application');
export const useUpdateJobApplication = () => useCommandMutation('update_job_application');
export const useDeleteJobApplication = () => useCommandMutation('delete_job_application');

export function useLeads(input: CommandInput<'list_leads'> = {}) {
  return useCommandQuery('list_leads', input, { entities: ['leads'] });
}
export const useCreateLead = () => useCommandMutation('create_lead');
export const useUpdateLead = () => useCommandMutation('update_lead');
export const useDeleteLead = () => useCommandMutation('delete_lead');
