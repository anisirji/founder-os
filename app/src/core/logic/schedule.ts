/**
 * Schedule validation + preview diff (SPEC §4 propose/apply_schedule, §6.4) and free time.
 *
 * Rules:
 *  - `fixed` and `protected` blocks are never moved, resized or deleted (unless the caller
 *    explicitly allows it for a direct user edit with `allowLockedChanges`).
 *  - No created or changed block may overlap any other block of the resulting plan.
 *    Pre-existing overlaps that the proposal does not touch (e.g. two Google meetings) are
 *    tolerated. Touching ends (10:00–11:00 and 11:00–12:00) are not overlaps.
 *  - end_at must be after start_at.
 */
import type { Id, IsoUtc, LocalDate, PlanBlock, Range, TimeZone, WorkingHours } from './types';
import { currentBlocks } from './plan';
import { subtractRanges } from './intervals';
import { localDayRange, minutesBetween, overlapMs, toIso, toMs } from './time';
import { workingWindowForDate } from './workingHours';

/** A block in a proposal. With an `id` of an existing block it is an update/move; otherwise a create. */
export type ProposedBlock = Omit<PlanBlock, 'id'> & { id?: Id };

export interface ScheduleProposal {
  upserts: ProposedBlock[];
  deletes?: Id[];
}

export type ScheduleErrorCode = 'LOCKED_BLOCK' | 'OVERLAP' | 'INVALID_RANGE' | 'NOT_FOUND' | 'DUPLICATE';

export interface ScheduleError {
  code: ScheduleErrorCode;
  message: string;
  /** Existing block id, or `new:<index>` for a created block. */
  ref: string;
  /** For OVERLAP: the other block's ref. */
  other_ref?: string;
}

export interface BlockMove {
  id: Id;
  before: PlanBlock;
  after: PlanBlock;
  /** True when start/end changed; false when only other fields (title, task…) changed. */
  time_changed: boolean;
}

export interface ScheduleDiff {
  created: Array<ProposedBlock & { ref: string }>;
  moved: BlockMove[];
  deleted: PlanBlock[];
  unchanged: Id[];
}

export interface ScheduleValidation {
  ok: boolean;
  errors: ScheduleError[];
  diff: ScheduleDiff;
  /** created + moved + deleted; > 3 means the UI must show a preview (SPEC §6.4). */
  change_count: number;
  needs_preview: boolean;
}

export interface ValidateScheduleOptions {
  /** Only for explicit direct user edits. AI/MCP/import must leave this false. */
  allowLockedChanges?: boolean;
}

function isLocked(b: PlanBlock): boolean {
  return b.kind === 'fixed' || b.protected;
}

const COMPARE_FIELDS: Array<keyof PlanBlock> = [
  'title',
  'project_id',
  'task_id',
  'kind',
  'protected',
  'start_at',
  'end_at',
];

export function validateSchedule(
  existingBlocks: readonly PlanBlock[],
  proposal: ScheduleProposal,
  options: ValidateScheduleOptions = {},
): ScheduleValidation {
  const errors: ScheduleError[] = [];
  const existing = new Map(currentBlocks(existingBlocks).map((b) => [b.id, b]));
  const diff: ScheduleDiff = { created: [], moved: [], deleted: [], unchanged: [] };
  const seen = new Set<Id>();
  const deletes = proposal.deletes ?? [];

  // Resulting plan, keyed by ref.
  const result = new Map<string, Range & { touched: boolean }>();
  for (const b of existing.values())
    result.set(b.id, { start_at: b.start_at, end_at: b.end_at, touched: false });

  for (const id of deletes) {
    const b = existing.get(id);
    if (seen.has(id)) {
      errors.push({ code: 'DUPLICATE', message: `Block ${id} appears more than once`, ref: id });
      continue;
    }
    seen.add(id);
    if (!b) {
      errors.push({ code: 'NOT_FOUND', message: `Block ${id} does not exist`, ref: id });
      continue;
    }
    if (isLocked(b) && !options.allowLockedChanges) {
      errors.push({
        code: 'LOCKED_BLOCK',
        message: `"${b.title}" is ${b.kind === 'fixed' ? 'fixed' : 'protected'} and cannot be deleted`,
        ref: id,
      });
      continue;
    }
    diff.deleted.push(b);
    result.delete(id);
  }

  proposal.upserts.forEach((p, idx) => {
    const ref = p.id ?? `new:${idx}`;
    const s = Date.parse(p.start_at);
    const e = Date.parse(p.end_at);
    if (Number.isNaN(s) || Number.isNaN(e) || e <= s) {
      errors.push({ code: 'INVALID_RANGE', message: `"${p.title}" must end after it starts`, ref });
      return;
    }
    if (p.id !== undefined) {
      if (seen.has(p.id)) {
        errors.push({ code: 'DUPLICATE', message: `Block ${p.id} appears more than once`, ref });
        return;
      }
      seen.add(p.id);
      const before = existing.get(p.id);
      if (!before) {
        errors.push({ code: 'NOT_FOUND', message: `Block ${p.id} does not exist`, ref });
        return;
      }
      const after: PlanBlock = { ...before, ...p, id: before.id, start_at: toIso(s), end_at: toIso(e) };
      const timeChanged = toMs(before.start_at) !== s || toMs(before.end_at) !== e;
      const changed =
        timeChanged ||
        COMPARE_FIELDS.some(
          (f) => f !== 'start_at' && f !== 'end_at' && (before[f] ?? null) !== (after[f] ?? null),
        );
      if (!changed) {
        diff.unchanged.push(before.id);
        return;
      }
      if (isLocked(before) && !options.allowLockedChanges) {
        errors.push({
          code: 'LOCKED_BLOCK',
          message: `"${before.title}" is ${before.kind === 'fixed' ? 'fixed' : 'protected'} and cannot be moved or edited`,
          ref,
        });
        return;
      }
      diff.moved.push({ id: before.id, before, after, time_changed: timeChanged });
      result.set(before.id, { start_at: after.start_at, end_at: after.end_at, touched: timeChanged });
    } else {
      diff.created.push({ ...p, start_at: toIso(s), end_at: toIso(e), ref });
      result.set(ref, { start_at: toIso(s), end_at: toIso(e), touched: true });
    }
  });

  // Overlap check: every touched block against every other block of the result.
  const entries = [...result.entries()].sort((a, b) => toMs(a[1].start_at) - toMs(b[1].start_at));
  const reported = new Set<string>();
  for (let i = 0; i < entries.length; i++) {
    const [refA, a] = entries[i]!;
    for (let j = i + 1; j < entries.length; j++) {
      const [refB, b] = entries[j]!;
      if (toMs(b.start_at) >= toMs(a.end_at)) break;
      if (!a.touched && !b.touched) continue;
      if (overlapMs(toMs(a.start_at), toMs(a.end_at), toMs(b.start_at), toMs(b.end_at)) <= 0) continue;
      const touchedRef = a.touched ? refA : refB;
      const otherRef = a.touched ? refB : refA;
      const key = [touchedRef, otherRef].sort().join('|');
      if (reported.has(key)) continue;
      reported.add(key);
      errors.push({
        code: 'OVERLAP',
        message: `${touchedRef} overlaps ${otherRef}`,
        ref: touchedRef,
        other_ref: otherRef,
      });
    }
  }

  const changeCount = diff.created.length + diff.moved.length + diff.deleted.length;
  return { ok: errors.length === 0, errors, diff, change_count: changeCount, needs_preview: changeCount > 3 };
}

export interface FreeSlotOptions {
  /** Limit to the working window of that day (default true when workingHours given). */
  workingHours?: WorkingHours | null;
  /** Ignore free time before this instant (e.g. now). */
  notBefore?: IsoUtc | null;
  /** Drop slots shorter than this (default 15). */
  minMinutes?: number;
}

export interface FreeSlot extends Range {
  minutes: number;
}

/**
 * Free time on a local day: the day's working window (or the whole local day when no working
 * hours are given) minus every current plan block (breaks included — they are planned time).
 */
export function freeSlots(
  date: LocalDate,
  tz: TimeZone,
  blocks: readonly PlanBlock[],
  options: FreeSlotOptions = {},
): FreeSlot[] {
  const minMinutes = options.minMinutes ?? 15;
  let window: Range | null;
  if (options.workingHours) {
    window = workingWindowForDate(date, { ...options.workingHours, timezone: tz });
  } else {
    window = localDayRange(date, tz);
  }
  if (!window) return [];
  if (options.notBefore) {
    const nb = toMs(options.notBefore);
    if (nb >= toMs(window.end_at)) return [];
    if (nb > toMs(window.start_at)) window = { ...window, start_at: toIso(nb) };
  }
  return subtractRanges([window], currentBlocks(blocks))
    .map((r) => ({ ...r, minutes: minutesBetween(r.start_at, r.end_at) }))
    .filter((r) => r.minutes >= minMinutes);
}
