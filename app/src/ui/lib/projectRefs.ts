import type { ProjectRef } from '../types';
import { PROJECT_COLOR_KEYS, type ProjectColorKey } from './projects';

/**
 * Adapter: app project rows (`list_projects` output) → the UI kit's `ProjectRef`.
 *
 * The UI kit colours projects through `colorKey` → `--project-<key>` in theme.css (one palette for the app,
 * shared by the timeline, cards and reports charts). The five default projects map by name; a renamed or
 * custom project keeps its palette slot through the colour it was created with (the five default hexes, also used
 * by seed files); anything else gets `unknown` (grey) until the palette grows. Charts that need a plain CSS colour use
 * `projectColor()`.
 */
export interface ProjectRowLike {
  id: string;
  name: string;
  area: 'career' | 'business';
  /** stored project colour (`#RRGGBB`); used to find the palette slot when the name is not a default one */
  color?: string | null;
}

const BY_NAME: Record<string, ProjectColorKey> = {
  career: 'career',
  side: 'side',
  client: 'client',
  learning: 'learning',
  personal: 'personal',
};

/** The default projects' stored colours (core/db/seed.ts DEFAULT_PROJECTS) → palette slot. */
const BY_HEX: Record<string, ProjectColorKey> = {
  '#e0a84f': 'career',
  '#4fb3a9': 'side',
  '#9b7fe0': 'client',
  '#e06b5f': 'learning',
  '#e58a3c': 'personal',
};

export function projectColorKey(name: string, color?: string | null): ProjectColorKey {
  const key = BY_NAME[name.toLowerCase().replace(/[^a-z0-9]/g, '')] ?? BY_HEX[(color ?? '').toLowerCase()];
  return key && (PROJECT_COLOR_KEYS as readonly string[]).includes(key) ? key : 'unknown';
}

export function toProjectRef(p: ProjectRowLike): ProjectRef {
  return { id: p.id, name: p.name, area: p.area, colorKey: projectColorKey(p.name, p.color) };
}

/** CSS colour for a project (for Recharts `ProjectMeta.color`). */
export function projectColor(p: Pick<ProjectRowLike, 'name' | 'color'>): string {
  return `var(--project-${projectColorKey(p.name, p.color)})`;
}
