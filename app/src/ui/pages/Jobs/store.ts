import { create } from 'zustand';
import type { StageFilter } from './model';

/** UI-only state of the Jobs tab (CONVENTIONS §12: domain data comes from queries). */
interface JobsUi {
  layout: 'list' | 'board';
  stage: StageFilter;
  search: string;
  set(patch: Partial<Pick<JobsUi, 'layout' | 'stage' | 'search'>>): void;
}

export const useJobsUi = create<JobsUi>((set) => ({
  layout: 'list',
  stage: 'open',
  search: '',
  set: (patch) => set(patch),
}));
