import { useCommandMutation, useCommandQuery } from '../lib/query';

/** Live (non-archived) projects. Owner: tasks/goals domain. */
export function useProjects(opts: { includeArchived?: boolean } = {}) {
  return useCommandQuery(
    'list_projects',
    { includeArchived: opts.includeArchived ?? false },
    { entities: ['projects'] },
  );
}

/** Projects grouped by focus status (DECISIONS §16) with the max-3-active warning. */
export function useFocusStatus() {
  return useCommandQuery('get_focus_status', {}, { entities: ['projects'] });
}

export const useSetProjectStatus = () => useCommandMutation('set_project_status');
export const useUpdateProject = () => useCommandMutation('update_project');
export const useCreateProject = () => useCommandMutation('create_project');
