import type { CommandInput } from '@shared/commands';
import { useCommandMutation, useCommandQuery } from '../lib/query';

export function useTasks(input: CommandInput<'list_tasks'> = {}) {
  return useCommandQuery('list_tasks', input, { entities: ['tasks'] });
}

/** The "Not now" list (DECISIONS §16). */
export const useParkedTasks = () => useTasks({ status: 'parked' });

export function useNextAction(input: CommandInput<'get_next_action'> = {}) {
  return useCommandQuery('get_next_action', input, {
    entities: ['tasks', 'goals', 'activity_intervals'],
  });
}

export const useCreateTask = () => useCommandMutation('create_task');
export const useUpdateTask = () => useCommandMutation('update_task');
export const useCompleteTask = () => useCommandMutation('complete_task');
export const useDropTask = () => useCommandMutation('drop_task');
export const useParkTask = () => useCommandMutation('park_task');
export const useReopenTask = () => useCommandMutation('reopen_task');
