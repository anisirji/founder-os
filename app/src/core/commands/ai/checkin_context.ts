import { and, eq, gt, isNull, lt } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { activityIntervals, planBlocks, projects, tasks } from '../../db/schema';
import { getPreference } from '../../preferences/read';

const hhmm = (iso: string, tz: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));

/** Planned blocks overlapping the period, as prompt text (computed by code, SPEC §5.2 pre-fill). */
export function plannedText(db: Db, start: string, end: string): string {
  const tz = getPreference(db, 'work.timezone');
  const names = new Map(
    db
      .select()
      .from(projects)
      .all()
      .map((p) => [p.id, p.name]),
  );
  return db
    .select()
    .from(planBlocks)
    .where(
      and(
        isNull(planBlocks.deletedAt),
        isNull(planBlocks.supersededBy),
        lt(planBlocks.startAt, end),
        gt(planBlocks.endAt, start),
      ),
    )
    .all()
    .sort((a, b) => a.startAt.localeCompare(b.startAt))
    .map(
      (b) =>
        `${hhmm(b.startAt, tz)}-${hhmm(b.endAt, tz)} ${b.title}${b.projectId ? ` (${names.get(b.projectId) ?? ''})` : ''}${b.taskId ? ` task=${b.taskId}` : ''}`,
    )
    .join('\n');
}

/** Timer-recorded minutes in the period, per label. */
export function recordedSummary(db: Db, start: string, end: string): string {
  const rows = db
    .select()
    .from(activityIntervals)
    .where(
      and(
        isNull(activityIntervals.deletedAt),
        eq(activityIntervals.source, 'timer'),
        lt(activityIntervals.startAt, end),
        gt(activityIntervals.endAt, start),
      ),
    )
    .all();
  const byLabel = new Map<string, number>();
  for (const r of rows) {
    const s = Math.max(Date.parse(r.startAt), Date.parse(start));
    const e = Math.min(Date.parse(r.endAt), Date.parse(end));
    const k = r.label ?? 'timer';
    byLabel.set(k, (byLabel.get(k) ?? 0) + Math.max(0, Math.round((e - s) / 60_000)));
  }
  return [...byLabel].map(([k, m]) => `${k}: ${m} min`).join('\n');
}

export function projectIdByName(db: Db, name: string | null): string | null {
  if (!name) return null;
  const n = name.toLowerCase();
  return (
    db
      .select()
      .from(projects)
      .where(isNull(projects.deletedAt))
      .all()
      .find((p) => p.name.toLowerCase() === n)?.id ?? null
  );
}

export function existingTaskId(db: Db, id: string | null): string | null {
  if (!id) return null;
  const t = db.select({ id: tasks.id, deletedAt: tasks.deletedAt }).from(tasks).where(eq(tasks.id, id)).get();
  return t && !t.deletedAt ? t.id : null;
}
