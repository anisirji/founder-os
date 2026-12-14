import { dueBlockReminders, type BlockReminder } from '../capture/notifications/blockReminders';
import type { Db } from '../db/client';
import { blocksOverlapping } from '../activity/rows';
import { firedReminderKeys } from './state';

const GRACE_MS = 2 * 60_000;

/**
 * Block reminders due at `now` (SPEC §5.4): 5 min before a block starts and at its end
 * ("Interview prep ended — switch to Recruiter follow-ups?"), via the capture module's pure
 * `dueBlockReminders`. Dedupe keys are persisted (tracking_state), so a relaunch never repeats one.
 * A snoozed block (`plan_blocks.snoozed_until`, set by `snooze_block`) skips its start reminder until the
 * snooze ends, then gets one "start now?" reminder.
 */
export function dueReminders(db: Db, now: Date, timeZone: string): BlockReminder[] {
  const t = now.getTime();
  const iso = now.toISOString();
  const blocks = blocksOverlapping(
    db,
    new Date(t - 3600_000).toISOString(),
    new Date(t + 21 * 60_000).toISOString(),
  );
  const fired = firedReminderKeys(db);
  const snoozed = new Set(blocks.filter((b) => b.snoozedUntil && b.snoozedUntil > iso).map((b) => b.id));
  const due = dueBlockReminders(
    blocks.map((b) => ({ id: b.id, title: b.title, startAt: b.startAt, endAt: b.endAt, kind: b.kind })),
    now,
    fired,
    { timeZone },
  ).filter((r) => !(r.kind === 'start_soon' && snoozed.has(r.blockId)));
  for (const b of blocks) {
    if (!b.snoozedUntil || b.kind === 'break') continue;
    const s = Date.parse(b.snoozedUntil);
    if (s > t || t - s > GRACE_MS || Date.parse(b.endAt) <= t) continue;
    const key = `${b.id}:snoozed:${b.snoozedUntil}`;
    if (fired.has(key)) continue;
    due.push({
      key,
      kind: 'start_soon',
      blockId: b.id,
      title: `${b.title} — start now?`,
      body: 'Your snoozed block is waiting.',
      dueAt: new Date(s),
    });
  }
  return due;
}
