import type { ProjectRef } from '../types';

/**
 * The five default projects (DECISIONS #6). `colorKey` maps to the CSS variable `--project-<colorKey>`
 * and to `data-project="<colorKey>"` scoping in theme.css. Colours carry meaning (DECISIONS #8):
 * career is violet, the four businesses each keep one stable hue.
 */
export const DEFAULT_PROJECTS: ProjectRef[] = [
  { id: 'career', name: 'Career', area: 'career', colorKey: 'career' },
  { id: 'side', name: 'Side project', area: 'business', colorKey: 'side' },
  { id: 'client', name: 'Client work', area: 'business', colorKey: 'client' },
  { id: 'learning', name: 'Learning', area: 'business', colorKey: 'learning' },
  { id: 'personal', name: 'Personal', area: 'business', colorKey: 'personal' },
];

export const PROJECT_COLOR_KEYS = ['career', 'side', 'client', 'learning', 'personal', 'unknown'] as const;
export type ProjectColorKey = (typeof PROJECT_COLOR_KEYS)[number];

export function projectColorVar(key: string | null | undefined): string {
  return `var(--project-${key && (PROJECT_COLOR_KEYS as readonly string[]).includes(key) ? key : 'unknown'})`;
}

export function findProject(projects: ProjectRef[], id: string | null | undefined): ProjectRef | undefined {
  return id ? projects.find((p) => p.id === id) : undefined;
}
