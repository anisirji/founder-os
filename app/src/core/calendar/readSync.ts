/**
 * Read sync: Google calendar -> plan_blocks(kind=meeting, protected, calendar_source=google).
 *
 * - First run (or after 410 Gone / window roll): full sync of [now - past, now + future) with singleEvents=true,
 *   then delete local blocks of that calendar that Google no longer returned.
 * - Afterwards: incremental sync with the stored syncToken (timeMin/timeMax are not allowed with syncToken; Google
 *   keeps the original window semantics, and we also drop anything outside the stored window ourselves).
 * - The sync token is saved only after the last page, so an interrupted run is simply repeated.
 */
import type { CalendarApi, calendar_v3 } from './api.js';
import { classifyError } from './errors.js';
import { mapEvent, type MapOptions } from './mapping.js';
import type { BlockRepository, CalendarLink, CalendarLinksRepository, Clock, Logger } from './types.js';

const DAY = 86_400_000;

export interface ReadSyncContext {
  api: CalendarApi;
  blocks: BlockRepository;
  links: CalendarLinksRepository;
  clock: Clock;
  logger: Logger;
  timeZone: string;
  windowPastDays: number;
  windowFutureDays: number;
  windowRollMs: number;
  allDay: 'skip' | 'block';
  skipDeclined: boolean;
  pageSize?: number;
}

export interface CalendarSyncResult {
  calendarId: string;
  mode: 'full' | 'incremental';
  /** True when an incremental sync hit 410 Gone and fell back to a full sync. */
  resynced: boolean;
  upserted: number;
  deleted: number;
}

function needsWindowRoll(link: CalendarLink, now: Date, ctx: ReadSyncContext): boolean {
  if (!link.windowStart || !link.windowEnd) return true;
  const anchoredAt = Date.parse(link.windowStart) + ctx.windowPastDays * DAY;
  return now.getTime() - anchoredAt >= ctx.windowRollMs;
}

export async function syncCalendar(ctx: ReadSyncContext, link: CalendarLink): Promise<CalendarSyncResult> {
  const now = ctx.clock.now();
  if (link.syncToken && !needsWindowRoll(link, now, ctx)) {
    try {
      return await incrementalSync(ctx, link);
    } catch (e) {
      if (classifyError(e) !== 'gone') throw e;
      ctx.logger.info('gcal: sync token expired (410), running full resync', { calendarId: link.calendarId });
      const r = await fullSync(ctx, link);
      return { ...r, resynced: true };
    }
  }
  return fullSync(ctx, link);
}

function mapOpts(ctx: ReadSyncContext, windowStart: Date, windowEnd: Date): MapOptions {
  return {
    allDay: ctx.allDay,
    skipDeclined: ctx.skipDeclined,
    timeZone: ctx.timeZone,
    windowStart,
    windowEnd,
  };
}

async function fullSync(ctx: ReadSyncContext, link: CalendarLink): Promise<CalendarSyncResult> {
  const now = ctx.clock.now();
  const windowStart = new Date(now.getTime() - ctx.windowPastDays * DAY);
  const windowEnd = new Date(now.getTime() + ctx.windowFutureDays * DAY);
  const opts = mapOpts(ctx, windowStart, windowEnd);

  const seen = new Set<string>();
  let upserted = 0;
  let deleted = 0;
  let pageToken: string | undefined;
  let nextSyncToken: string | null = null;
  do {
    const { data } = await ctx.api.events.list({
      calendarId: link.calendarId,
      timeMin: windowStart.toISOString(),
      timeMax: windowEnd.toISOString(),
      singleEvents: true,
      showDeleted: false,
      maxResults: ctx.pageSize ?? 250,
      ...(pageToken ? { pageToken } : {}),
    });
    for (const ev of data.items ?? []) {
      const r = mapEvent(link.calendarId, ev, opts);
      if (r.action === 'upsert') {
        await ctx.blocks.upsertGoogleBlock(r.block);
        seen.add(r.block.eventId);
        upserted++;
      }
    }
    pageToken = data.nextPageToken ?? undefined;
    if (!pageToken) nextSyncToken = data.nextSyncToken ?? null;
  } while (pageToken);

  // Anything we hold locally that Google did not return is gone (deleted, moved out of window, now skipped).
  for (const id of await ctx.blocks.listGoogleEventIds(link.calendarId)) {
    if (!seen.has(id)) {
      await ctx.blocks.deleteGoogleBlock(link.calendarId, id);
      deleted++;
    }
  }

  await ctx.links.upsert({
    ...link,
    syncToken: nextSyncToken,
    windowStart: windowStart.toISOString(),
    windowEnd: windowEnd.toISOString(),
    lastSyncedAt: ctx.clock.now().toISOString(),
  });
  ctx.logger.debug('gcal: full sync done', { calendarId: link.calendarId, upserted, deleted });
  return { calendarId: link.calendarId, mode: 'full', resynced: false, upserted, deleted };
}

async function incrementalSync(ctx: ReadSyncContext, link: CalendarLink): Promise<CalendarSyncResult> {
  const opts = mapOpts(ctx, new Date(link.windowStart!), new Date(link.windowEnd!));
  let upserted = 0;
  let deleted = 0;
  let localIds: string[] | null = null;
  let pageToken: string | undefined;
  let nextSyncToken: string | null = null;

  const remove = async (eventId: string) => {
    await ctx.blocks.deleteGoogleBlock(link.calendarId, eventId);
    deleted++;
  };

  do {
    const { data } = await ctx.api.events.list({
      calendarId: link.calendarId,
      syncToken: link.syncToken!,
      singleEvents: true,
      showDeleted: true,
      maxResults: ctx.pageSize ?? 250,
      ...(pageToken ? { pageToken } : {}),
    });
    for (const ev of data.items ?? []) {
      if (!ev.id) continue;
      const r = mapEvent(link.calendarId, ev, opts);
      if (r.action === 'upsert') {
        await ctx.blocks.upsertGoogleBlock(r.block);
        upserted++;
        continue;
      }
      await remove(ev.id);
      if (r.reason === 'cancelled' && isSeriesMaster(ev)) {
        // A whole recurring series was cancelled: drop its expanded instances (IDs are `<masterId>_<suffix>`).
        localIds ??= await ctx.blocks.listGoogleEventIds(link.calendarId);
        for (const id of localIds) if (id.startsWith(`${ev.id}_`)) await remove(id);
      }
    }
    pageToken = data.nextPageToken ?? undefined;
    if (!pageToken) nextSyncToken = data.nextSyncToken ?? null;
  } while (pageToken);

  await ctx.links.upsert({ ...link, syncToken: nextSyncToken, lastSyncedAt: ctx.clock.now().toISOString() });
  ctx.logger.debug('gcal: incremental sync done', { calendarId: link.calendarId, upserted, deleted });
  return { calendarId: link.calendarId, mode: 'incremental', resynced: false, upserted, deleted };
}

/** A cancelled event that is not itself an instance (instances carry recurringEventId). */
function isSeriesMaster(ev: calendar_v3.Schema$Event): boolean {
  return !ev.recurringEventId;
}

/** Removes every block imported from a calendar (used when the owner deselects it). */
export async function purgeCalendar(blocks: BlockRepository, calendarId: string): Promise<number> {
  const ids = await blocks.listGoogleEventIds(calendarId);
  for (const id of ids) await blocks.deleteGoogleBlock(calendarId, id);
  return ids.length;
}
