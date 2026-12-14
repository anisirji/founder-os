/**
 * Activity-interval maths and the SPEC §3 overlap invariant:
 * "Activity intervals of confirmed/timer source cannot overlap. Inserting a new one trims or
 *  splits the older one, and the trim is logged."
 *
 * Everything here is pure: callers pass the current rows and get back the writes to perform.
 */
import type { ActivityInterval, Id, IntervalSource, IsoUtc, Range, Session } from './types';
import { MINUTE_MS, isActive, overlapMs, toIso, toMs } from './time';

/** Sources that count as recorded evidence and must never overlap each other. */
export const RECORDED_SOURCES: readonly IntervalSource[] = ['timer', 'confirmed'];
/** Placeholder sources: not evidence, may be replaced by recorded time. */
export const PLACEHOLDER_SOURCES: readonly IntervalSource[] = ['suggested', 'unknown'];

export function isRecordedSource(source: IntervalSource): boolean {
  return source === 'timer' || source === 'confirmed';
}

// ---------------------------------------------------------------------------
// Range helpers
// ---------------------------------------------------------------------------

interface MsRange {
  s: number;
  e: number;
}

function toMsRange(r: Range): MsRange {
  return { s: toMs(r.start_at), e: toMs(r.end_at) };
}

function fromMsRange(r: MsRange): Range {
  return { start_at: toIso(r.s), end_at: toIso(r.e) };
}

function mergeMs(ranges: MsRange[]): MsRange[] {
  const sorted = ranges.filter((r) => r.e > r.s).sort((a, b) => a.s - b.s || a.e - b.e);
  const out: MsRange[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.s <= last.e) last.e = Math.max(last.e, r.e);
    else out.push({ ...r });
  }
  return out;
}

function subtractMs(base: MsRange[], minus: MsRange[]): MsRange[] {
  const m = mergeMs(minus);
  const out: MsRange[] = [];
  for (const b of mergeMs(base)) {
    let cur = b.s;
    for (const x of m) {
      if (x.e <= cur) continue;
      if (x.s >= b.e) break;
      if (x.s > cur) out.push({ s: cur, e: Math.min(x.s, b.e) });
      cur = Math.max(cur, x.e);
      if (cur >= b.e) break;
    }
    if (cur < b.e) out.push({ s: cur, e: b.e });
  }
  return out;
}

/** Union of ranges, sorted, with touching/overlapping ranges merged. Empty ranges are dropped. */
export function mergeRanges(ranges: readonly Range[]): Range[] {
  return mergeMs(ranges.map(toMsRange)).map(fromMsRange);
}

/** `base` minus `minus` (both treated as unions). Result is sorted and disjoint. */
export function subtractRanges(base: readonly Range[], minus: readonly Range[]): Range[] {
  return subtractMs(base.map(toMsRange), minus.map(toMsRange)).map(fromMsRange);
}

/** Intersection of two unions of ranges. */
export function intersectRanges(a: readonly Range[], b: readonly Range[]): Range[] {
  const A = mergeMs(a.map(toMsRange));
  const B = mergeMs(b.map(toMsRange));
  const out: MsRange[] = [];
  let i = 0;
  let j = 0;
  while (i < A.length && j < B.length) {
    const x = A[i]!;
    const y = B[j]!;
    const s = Math.max(x.s, y.s);
    const e = Math.min(x.e, y.e);
    if (e > s) out.push({ s, e });
    if (x.e < y.e) i++;
    else j++;
  }
  return out.map(fromMsRange);
}

/**
 * Clip a range-like row to a window. Returns a copy with clipped start/end, or null when the
 * row does not overlap the window (touching counts as not overlapping).
 */
export function clipToRange<T extends Range>(row: T, window: Range): T | null {
  const s = Math.max(toMs(row.start_at), toMs(window.start_at));
  const e = Math.min(toMs(row.end_at), toMs(window.end_at));
  if (e <= s) return null;
  return { ...row, start_at: toIso(s), end_at: toIso(e) };
}

/**
 * Minutes covered by the UNION of `ranges` inside `window` (overlaps are not double-counted).
 * Accepts any range-like rows (intervals, blocks…).
 */
export function minutesInRange(ranges: readonly Range[], window: Range): number {
  const w = toMsRange(window);
  if (w.e <= w.s) return 0;
  const clipped = ranges.map(toMsRange).map((r) => ({ s: Math.max(r.s, w.s), e: Math.min(r.e, w.e) }));
  return mergeMs(clipped).reduce((sum, r) => sum + (r.e - r.s), 0) / MINUTE_MS;
}

/** Overlap in minutes between two ranges. */
export function overlapMinutes(a: Range, b: Range): number {
  return overlapMs(toMs(a.start_at), toMs(a.end_at), toMs(b.start_at), toMs(b.end_at)) / MINUTE_MS;
}

/**
 * Merge touching intervals that describe the same activity (same project, task, label, source,
 * is_work, checkin, session). The earlier interval's id is kept. Input order does not matter.
 * Overlapping (not just touching) intervals are left alone.
 */
export function mergeAdjacentIntervals(intervals: readonly ActivityInterval[]): ActivityInterval[] {
  const sorted = intervals
    .filter(isActive)
    .slice()
    .sort((a, b) => toMs(a.start_at) - toMs(b.start_at));
  const out: ActivityInterval[] = [];
  const key = (i: ActivityInterval) =>
    [
      i.project_id,
      i.task_id ?? null,
      i.label ?? null,
      i.source,
      i.is_work,
      i.checkin_id ?? null,
      i.session_id ?? null,
    ].join('|');
  for (const cur of sorted) {
    const last = out[out.length - 1];
    if (last && toMs(last.end_at) === toMs(cur.start_at) && key(last) === key(cur)) {
      out[out.length - 1] = { ...last, end_at: cur.end_at };
    } else {
      out.push({ ...cur });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Insert with overlap invariant
// ---------------------------------------------------------------------------

export type IntervalWrite =
  | { op: 'insert'; interval: ActivityInterval }
  | { op: 'update'; id: Id; before: ActivityInterval; after: ActivityInterval }
  | { op: 'delete'; id: Id; before: ActivityInterval };

export type TrimKind = 'trim_start' | 'trim_end' | 'split' | 'remove';

/** One log line per older interval that was changed (for change_log / UI notices). */
export interface TrimLog {
  interval_id: Id;
  source: IntervalSource;
  kind: TrimKind;
  before: Range;
  /** Remaining pieces of the older interval (0 for remove, 2 for split). */
  after: Range[];
  /** Id(s) of the new pieces created by a split. */
  created_ids: Id[];
  by_interval_id: Id;
}

export interface InsertIntervalOptions {
  /**
   * What happens to overlapping `suggested`/`unknown` intervals when a recorded
   * (timer/confirmed) interval is inserted. Default 'trim': recorded evidence replaces the
   * placeholder for the overlapping minutes. 'keep' leaves them untouched.
   */
  placeholderPolicy?: 'trim' | 'keep';
  /**
   * Id factory for new rows created by splits or by an `unknown` insert that ends up in
   * several pieces. Default is deterministic: `${baseId}.1`, `${baseId}.2`… Pass a ULID
   * generator in the app.
   */
  makeId?: (baseId: Id) => Id;
}

export interface InsertIntervalResult {
  /** Writes in the order they should be applied. */
  writes: IntervalWrite[];
  /** Human/machine-readable record of every trim, for change_log. */
  trims: TrimLog[];
  /** The full active set after applying `writes`, sorted by start. */
  intervals: ActivityInterval[];
}

/**
 * Insert an activity interval, enforcing the overlap invariant.
 *
 * - `timer`/`confirmed`: the NEW interval wins. Every older overlapping `timer`/`confirmed`
 *   interval is trimmed (start or end), split in two (when it fully contains the new one) or
 *   deleted (when fully covered). Overlapping `suggested`/`unknown` placeholders get the same
 *   treatment unless `placeholderPolicy: 'keep'`.
 * - `unknown`: only fills gaps. It is clipped to the parts NOT already covered by
 *   timer/confirmed/unknown intervals; it may become several pieces or nothing at all. It never
 *   changes existing rows.
 * - `suggested`: inserted as-is (an overlay/proposal); never changes existing rows.
 *
 * Throws RangeError when end_at <= start_at.
 */
export function insertInterval(
  existing: readonly ActivityInterval[],
  incoming: ActivityInterval,
  options: InsertIntervalOptions = {},
): InsertIntervalResult {
  const placeholderPolicy = options.placeholderPolicy ?? 'trim';
  const counters = new Map<Id, number>();
  const makeId =
    options.makeId ??
    ((base: Id) => {
      const n = (counters.get(base) ?? 0) + 1;
      counters.set(base, n);
      return `${base}.${n}`;
    });

  const inS = toMs(incoming.start_at);
  const inE = toMs(incoming.end_at);
  if (!(inE > inS)) throw new RangeError('Interval end_at must be after start_at');
  const inc: ActivityInterval = { ...incoming, start_at: toIso(inS), end_at: toIso(inE) };

  const active = existing.filter((i) => isActive(i) && i.id !== inc.id);
  const writes: IntervalWrite[] = [];
  const trims: TrimLog[] = [];

  if (inc.source === 'suggested') {
    writes.push({ op: 'insert', interval: inc });
  } else if (inc.source === 'unknown') {
    const blockers = active
      .filter((i) => i.source !== 'suggested')
      .map((i) => ({ s: toMs(i.start_at), e: toMs(i.end_at) }));
    const pieces = subtractMs([{ s: inS, e: inE }], blockers);
    pieces.forEach((p, idx) => {
      writes.push({
        op: 'insert',
        interval: {
          ...inc,
          id: idx === 0 ? inc.id : makeId(inc.id),
          start_at: toIso(p.s),
          end_at: toIso(p.e),
        },
      });
    });
  } else {
    const affected = (i: ActivityInterval) => isRecordedSource(i.source) || placeholderPolicy === 'trim';
    const overlapping = active
      .filter((i) => affected(i) && overlapMs(toMs(i.start_at), toMs(i.end_at), inS, inE) > 0)
      .sort((a, b) => toMs(a.start_at) - toMs(b.start_at));

    for (const old of overlapping) {
      const oS = toMs(old.start_at);
      const oE = toMs(old.end_at);
      const before: Range = { start_at: old.start_at, end_at: old.end_at };
      if (oS >= inS && oE <= inE) {
        writes.push({ op: 'delete', id: old.id, before: old });
        trims.push({
          interval_id: old.id,
          source: old.source,
          kind: 'remove',
          before,
          after: [],
          created_ids: [],
          by_interval_id: inc.id,
        });
      } else if (oS < inS && oE > inE) {
        const left: ActivityInterval = { ...old, end_at: toIso(inS) };
        const right: ActivityInterval = { ...old, id: makeId(old.id), start_at: toIso(inE) };
        writes.push({ op: 'update', id: old.id, before: old, after: left });
        writes.push({ op: 'insert', interval: right });
        trims.push({
          interval_id: old.id,
          source: old.source,
          kind: 'split',
          before,
          after: [
            { start_at: left.start_at, end_at: left.end_at },
            { start_at: right.start_at, end_at: right.end_at },
          ],
          created_ids: [right.id],
          by_interval_id: inc.id,
        });
      } else if (oS < inS) {
        const after: ActivityInterval = { ...old, end_at: toIso(inS) };
        writes.push({ op: 'update', id: old.id, before: old, after });
        trims.push({
          interval_id: old.id,
          source: old.source,
          kind: 'trim_end',
          before,
          after: [{ start_at: after.start_at, end_at: after.end_at }],
          created_ids: [],
          by_interval_id: inc.id,
        });
      } else {
        const after: ActivityInterval = { ...old, start_at: toIso(inE) };
        writes.push({ op: 'update', id: old.id, before: old, after });
        trims.push({
          interval_id: old.id,
          source: old.source,
          kind: 'trim_start',
          before,
          after: [{ start_at: after.start_at, end_at: after.end_at }],
          created_ids: [],
          by_interval_id: inc.id,
        });
      }
    }
    writes.push({ op: 'insert', interval: inc });
  }

  return { writes, trims, intervals: applyIntervalWrites(existing, writes) };
}

/** Apply writes to a list of rows (pure). Returns active rows sorted by start then id. */
export function applyIntervalWrites(
  existing: readonly ActivityInterval[],
  writes: readonly IntervalWrite[],
): ActivityInterval[] {
  const map = new Map<Id, ActivityInterval>();
  for (const i of existing) if (isActive(i)) map.set(i.id, i);
  for (const w of writes) {
    if (w.op === 'insert') map.set(w.interval.id, w.interval);
    else if (w.op === 'update') map.set(w.id, w.after);
    else map.delete(w.id);
  }
  return [...map.values()].sort((a, b) => toMs(a.start_at) - toMs(b.start_at) || a.id.localeCompare(b.id));
}

/**
 * Returns pairs of recorded (timer/confirmed) intervals that overlap — i.e. invariant
 * violations. Empty array = data is consistent.
 */
export function findRecordedOverlaps(intervals: readonly ActivityInterval[]): Array<[Id, Id]> {
  const rec = intervals
    .filter((i) => isActive(i) && isRecordedSource(i.source))
    .sort((a, b) => toMs(a.start_at) - toMs(b.start_at));
  const out: Array<[Id, Id]> = [];
  for (let i = 0; i < rec.length; i++) {
    for (let j = i + 1; j < rec.length; j++) {
      const a = rec[i]!;
      const b = rec[j]!;
      if (toMs(b.start_at) >= toMs(a.end_at)) break;
      out.push([a.id, b.id]);
    }
  }
  return out;
}

/**
 * Turn a running/paused session into a provisional `timer` interval ending at `now`
 * (or `ended_at` when stopped), so pre-fill and metrics can include live time.
 * Paused time cannot be located inside the session, so it is subtracted from the end.
 * Returns null when nothing positive remains.
 */
export function sessionToProvisionalInterval(session: Session, now: IsoUtc): ActivityInterval | null {
  const s = toMs(session.started_at);
  const rawEnd = session.ended_at ? toMs(session.ended_at) : toMs(now);
  const e = rawEnd - Math.max(0, session.paused_ms);
  if (e <= s) return null;
  return {
    id: `provisional:${session.id}`,
    start_at: toIso(s),
    end_at: toIso(e),
    project_id: session.project_id,
    task_id: session.task_id ?? null,
    label: null,
    source: 'timer',
    is_work: true,
    session_id: session.id,
  };
}

/** Net session minutes = (ended_at|now − started_at) − paused. Never negative. */
export function sessionMinutes(session: Session, now?: IsoUtc): number {
  const end = session.ended_at ?? now;
  if (!end) return 0;
  return Math.max(0, (toMs(end) - toMs(session.started_at) - Math.max(0, session.paused_ms)) / MINUTE_MS);
}
