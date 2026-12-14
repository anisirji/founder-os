/**
 * Focus limits (DECISIONS §16): projects are active / queued / frozen and at most 3 are active
 * "missions" at a time. The limit warns, it never blocks.
 */
import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client';
import { projects } from '../db/schema';

export const MAX_ACTIVE_PROJECTS = 3;

export function activeProjectCount(db: Db): number {
  return db
    .select({ id: projects.id })
    .from(projects)
    .where(and(isNull(projects.deletedAt), eq(projects.archived, false), eq(projects.status, 'active')))
    .all().length;
}

export function focusWarning(activeCount: number): string | null {
  return activeCount > MAX_ACTIVE_PROJECTS
    ? `${activeCount} active projects: focus works best with at most ${MAX_ACTIVE_PROJECTS}. Queue or freeze one.`
    : null;
}
