/**
 * Block reminders (SPEC §5.4): 5 min before a block starts, and at block end
 * ("Interview prep ended — switch to Recruiter follow-ups?"). Pure functions;
 * the scheduler tick (30 s) calls dueBlockReminders() with blocks from the DB.
 */

export interface ReminderBlock {
  id: string;
  title: string;
  startAt: string | Date;
  endAt: string | Date;
  kind: 'fixed' | 'flexible' | 'break' | 'meeting';
}

export type ReminderKind = 'start_soon' | 'ended';

export interface BlockReminder {
  /** Stable dedupe key: `${blockId}:${kind}:${startOrEndIso}` (changes if the block moves). */
  key: string;
  kind: ReminderKind;
  blockId: string;
  nextBlockId?: string;
  title: string;
  body: string;
  /** When it was due. */
  dueAt: Date;
}

export interface ReminderOptions {
  /** Default 5 min. */
  leadMs?: number;
  /** A reminder older than this (sleep, app closed) is dropped instead of shown late. Default 2 min. */
  graceMs?: number;
  /** A block starting within this long after another ends is offered as "switch to". Default 15 min. */
  nextWithinMs?: number;
  /** Kinds that get a start-soon reminder. Default all except 'break'. */
  startKinds?: ReminderBlock['kind'][];
  /** Kinds that get an end reminder. Default all except 'break'. */
  endKinds?: ReminderBlock['kind'][];
}

const toDate = (v: string | Date): Date => (v instanceof Date ? v : new Date(v));

function fmtTime(d: Date, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    ...(timeZone ? { timeZone } : {}),
  }).format(d);
}

/**
 * Reminders that are due at `now` and not yet in `fired`. Callers add the
 * returned keys to `fired` (persist them if you want restart-proof dedupe;
 * the grace window already keeps restarts from repeating more than once).
 */
export function dueBlockReminders(
  blocks: readonly ReminderBlock[],
  now: Date,
  fired: ReadonlySet<string>,
  opts: ReminderOptions & { timeZone?: string } = {},
): BlockReminder[] {
  const lead = opts.leadMs ?? 5 * 60_000;
  const grace = opts.graceMs ?? 2 * 60_000;
  const nextWithin = opts.nextWithinMs ?? 15 * 60_000;
  const startKinds = new Set(opts.startKinds ?? ['fixed', 'flexible', 'meeting']);
  const endKinds = new Set(opts.endKinds ?? ['fixed', 'flexible', 'meeting']);
  const t = now.getTime();

  const sorted = blocks
    .map((b) => ({ ...b, s: toDate(b.startAt), e: toDate(b.endAt) }))
    .filter((b) => !Number.isNaN(b.s.getTime()) && !Number.isNaN(b.e.getTime()) && b.e > b.s)
    .sort((a, b) => a.s.getTime() - b.s.getTime());

  const out: BlockReminder[] = [];
  for (const b of sorted) {
    if (startKinds.has(b.kind)) {
      const due = b.s.getTime() - lead;
      // window: [start − lead, min(start, due + grace)] — never after it started
      if (t >= due && t < b.s.getTime() && t - due <= Math.max(grace, 0)) {
        const key = `${b.id}:start_soon:${b.s.toISOString()}`;
        if (!fired.has(key)) {
          const mins = Math.max(1, Math.round((b.s.getTime() - t) / 60_000));
          out.push({
            key,
            kind: 'start_soon',
            blockId: b.id,
            title: `${b.title} starts in ${mins} min`,
            body: `${fmtTime(b.s, opts.timeZone)}–${fmtTime(b.e, opts.timeZone)}`,
            dueAt: new Date(due),
          });
        }
      }
    }
    if (endKinds.has(b.kind)) {
      const due = b.e.getTime();
      if (t >= due && t - due <= grace) {
        const key = `${b.id}:ended:${b.e.toISOString()}`;
        if (!fired.has(key)) {
          const next = sorted.find(
            (n) =>
              n.id !== b.id &&
              n.kind !== 'break' &&
              n.s.getTime() >= due - 60_000 &&
              n.s.getTime() - due <= nextWithin,
          );
          out.push({
            key,
            kind: 'ended',
            blockId: b.id,
            ...(next ? { nextBlockId: next.id } : {}),
            title: next ? `${b.title} ended — switch to ${next.title}?` : `${b.title} ended`,
            body: next
              ? `Next: ${next.title} at ${fmtTime(next.s, opts.timeZone)}`
              : 'Log what you did, or pick the next task.',
            dueAt: new Date(due),
          });
        }
      }
    }
  }
  return out.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
}

/** Forget fired keys older than a day so the set does not grow forever. */
export function pruneFired(fired: Map<string, number>, now: Date, maxAgeMs = 24 * 3600_000): void {
  for (const [k, at] of fired) if (now.getTime() - at > maxAgeMs) fired.delete(k);
}
