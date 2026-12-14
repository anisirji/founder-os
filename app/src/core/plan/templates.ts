/**
 * Day templates + weekly project map (DECISIONS §19) and "Fill my day / week from template".
 *
 * Filling turns the weekday's active template into flexible plan blocks for a local date:
 * - local HH:MM → UTC in `work.timezone`;
 * - a `focusProjectSlot` block takes the day's focus project from `project_map` (title gets "— <project>");
 * - time already planned (any current block) is subtracted, so filling twice adds nothing and Google
 *   meetings are respected; for today, time before now is skipped;
 * - pieces shorter than 15 minutes are dropped.
 * The result is a proposal for apply_schedule (preview + one undo), never written directly.
 */
import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client';
import { dayTemplates, projectMap, projects, type DayTemplateBlock } from '../db/schema';
import {
  addLocalDays,
  localDateOf,
  localDayRange,
  localWeekRange,
  minutesBetween,
  parseWallTime,
  subtractRanges,
  toIso,
  weekdayOfLocalDate,
  zonedToUtc,
  type Range,
} from '../logic';
import { currentBlocksIn, timezoneOf } from './blocks';
import type { BlockChangeInput } from './schedule';

export const WEEKDAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** 0–6 (0 = Sunday) or a weekday name ("monday", "mon"). */
export const weekdayInput = z.union([
  z.number().int().min(0).max(6),
  z
    .string()
    .trim()
    .toLowerCase()
    .transform((s, ctx) => {
      const i = WEEKDAY_NAMES.findIndex((n) => n === s || n.slice(0, 3) === s);
      if (i < 0) {
        ctx.addIssue({ code: 'custom', message: `Unknown weekday "${s}"` });
        return z.NEVER;
      }
      return i;
    }),
]);

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/, 'Use HH:MM (24h)');

export const templateBlockInput = z.object({
  start: hhmm,
  end: hhmm,
  title: z.string().trim().min(1).max(200),
  projectId: z.string().nullable().optional(),
  kind: z.enum(['fixed', 'flexible', 'break', 'meeting']).default('flexible'),
  focusProjectSlot: z.boolean().default(false),
});

/** Sort blocks and check that each ends after it starts and none overlap. Returns an error message or null. */
export function checkTemplateBlocks(blocks: DayTemplateBlock[]): string | null {
  const sorted = [...blocks].sort((a, b) => parseWallTime(a.start) - parseWallTime(b.start));
  let prevEnd = -1;
  let prevTitle = '';
  for (const b of sorted) {
    const s = parseWallTime(b.start);
    const e = parseWallTime(b.end);
    if (e <= s) return `"${b.title}" must end after it starts`;
    if (s < prevEnd) return `"${b.title}" overlaps "${prevTitle}"`;
    prevEnd = e;
    prevTitle = b.title;
  }
  return null;
}

export function sortTemplateBlocks(blocks: DayTemplateBlock[]): DayTemplateBlock[] {
  return [...blocks].sort((a, b) => parseWallTime(a.start) - parseWallTime(b.start));
}

export function activeTemplate(db: Db, weekday: number) {
  return db
    .select()
    .from(dayTemplates)
    .where(
      and(eq(dayTemplates.weekday, weekday), eq(dayTemplates.active, true), isNull(dayTemplates.deletedAt)),
    )
    .orderBy(asc(dayTemplates.id))
    .get();
}

export function mapEntry(db: Db, weekday: number) {
  return db
    .select()
    .from(projectMap)
    .where(and(eq(projectMap.weekday, weekday), isNull(projectMap.deletedAt)))
    .orderBy(asc(projectMap.id))
    .get();
}

/** "Delivery (focus project of the day)" + Client work → "Delivery — Client work". */
export function focusTitle(title: string, projectName: string): string {
  const base = title.replace(/\s*\([^)]*\)\s*$/, '').trim() || title;
  return `${base} — ${projectName}`;
}

export interface FillDay {
  date: string;
  weekday: number;
  templateId: string | null;
  templateName: string | null;
  focusProjectId: string | null;
  focusLabel: string | null;
}

export interface FillSkip {
  date: string;
  title: string;
  reason: 'already_planned' | 'past' | 'too_short';
}

export interface TemplateFill {
  days: FillDay[];
  upserts: BlockChangeInput[];
  skipped: FillSkip[];
}

const MIN_PIECE_MIN = 15;
const ceilTo5Min = (ms: number) => Math.ceil(ms / 300_000) * 300_000;

/** Local dates to fill: one day, or the Mon–Sun week containing `date`. */
export function fillDates(date: string, scope: 'day' | 'week', tz: string): string[] {
  if (scope === 'day') return [date];
  const week = localWeekRange(localDayRange(date, tz).start_at, tz, 1);
  const monday = localDateOf(week.start_at, tz);
  return Array.from({ length: 7 }, (_, i) => addLocalDays(monday, i));
}

export function buildTemplateFill(db: Db, dates: string[], now: Date): TemplateFill {
  const tz = timezoneOf(db);
  const names = new Map(
    db
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(isNull(projects.deletedAt))
      .all()
      .map((p) => [p.id, p.name]),
  );
  const nowMs = now.getTime();
  const out: TemplateFill = { days: [], upserts: [], skipped: [] };

  for (const date of dates) {
    const weekday = weekdayOfLocalDate(date);
    const tpl = activeTemplate(db, weekday);
    const map = mapEntry(db, weekday);
    const focusProjectId = map?.projectId && names.has(map.projectId) ? map.projectId : null;
    out.days.push({
      date,
      weekday,
      templateId: tpl?.id ?? null,
      templateName: tpl?.name ?? null,
      focusProjectId,
      focusLabel: map?.label ?? (focusProjectId ? (names.get(focusProjectId) ?? null) : null),
    });
    if (!tpl) continue;
    const day = localDayRange(date, tz);
    if (Date.parse(day.end_at) <= nowMs) {
      for (const b of tpl.blocks) out.skipped.push({ date, title: b.title, reason: 'past' });
      continue;
    }
    const occupied: Range[] = currentBlocksIn(db, day.start_at, day.end_at).map((b) => ({
      start_at: b.startAt,
      end_at: b.endAt,
    }));
    const notBefore = ceilTo5Min(nowMs);
    for (const b of sortTemplateBlocks(tpl.blocks)) {
      const start = zonedToUtc(date, parseWallTime(b.start), tz, true)!;
      const end = zonedToUtc(date, parseWallTime(b.end), tz, true)!;
      let pieces: Range[] = [{ start_at: start, end_at: end }];
      if (Date.parse(end) <= notBefore) {
        out.skipped.push({ date, title: b.title, reason: 'past' });
        continue;
      }
      if (Date.parse(start) < notBefore) pieces = [{ start_at: toIso(notBefore), end_at: end }];
      const free = subtractRanges(pieces, occupied);
      const kept = free.filter((r) => minutesBetween(r.start_at, r.end_at) >= MIN_PIECE_MIN);
      if (!kept.length) {
        out.skipped.push({ date, title: b.title, reason: free.length ? 'too_short' : 'already_planned' });
        continue;
      }
      const focus = b.focusProjectSlot ? focusProjectId : null;
      const title = focus ? focusTitle(b.title, names.get(focus)!) : b.title;
      const projectId = focus ?? (b.projectId && names.has(b.projectId) ? b.projectId : null);
      for (const r of kept) {
        out.upserts.push({
          title,
          projectId,
          startAt: r.start_at,
          endAt: r.end_at,
          kind: b.kind,
          protected: false,
          templateId: tpl.id,
        });
        occupied.push(r);
      }
    }
  }
  return out;
}
