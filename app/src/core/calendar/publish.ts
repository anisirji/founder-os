/**
 * One-way publish of selected local blocks to the dedicated "Founder OS" calendar.
 *
 * Idempotency:
 * - Event IDs are deterministic: sha256(blockId) in base32hex-safe hex. A crash between insert and storing
 *   `external_event_id` cannot create a duplicate: the retry gets 409 and becomes an update.
 * - Each event carries extendedProperties.private { aniOs: '1', aniBlockId, aniHash }. Unchanged blocks
 *   (same hash) cause no API write.
 * - Events on the app calendar whose block is no longer publishable are deleted (the calendar is ours alone).
 */
import { createHash } from 'node:crypto';
import type { CalendarApi, calendar_v3 } from './api.js';
import { classifyError, errorMessage } from './errors.js';
import type {
  BlockRepository,
  CalendarLink,
  CalendarLinksRepository,
  Clock,
  Logger,
  PublishableBlock,
} from './types.js';

export interface PublishContext {
  api: CalendarApi;
  blocks: BlockRepository;
  links: CalendarLinksRepository;
  clock: Clock;
  logger: Logger;
  timeZone: string;
  appCalendarName: string;
}

export interface PublishResult {
  calendarId: string;
  created: number;
  updated: number;
  deleted: number;
  unchanged: number;
  failed: { blockId: string; error: string }[];
}

/** Google event IDs: 5–1024 chars of base32hex (a–v, 0–9). Hex is a subset. */
export function eventIdForBlock(blockId: string): string {
  return 'ani' + createHash('sha256').update(`ani-os-block:${blockId}`).digest('hex').slice(0, 40);
}

export function blockHash(b: PublishableBlock): string {
  const canonical = JSON.stringify([
    b.title,
    new Date(b.startAt).toISOString(),
    new Date(b.endAt).toISOString(),
    b.description ?? '',
  ]);
  return createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

function eventBody(b: PublishableBlock, eventId: string, hash: string): calendar_v3.Schema$Event {
  return {
    id: eventId,
    status: 'confirmed', // also revives an event previously deleted with the same id
    summary: b.title,
    description: b.description
      ? `${b.description}\n\nPublished from Founder OS`
      : 'Published from Founder OS',
    start: { dateTime: new Date(b.startAt).toISOString() },
    end: { dateTime: new Date(b.endAt).toISOString() },
    reminders: { useDefault: false, overrides: [] }, // Founder OS does its own check-ins; no duplicate pings
    extendedProperties: { private: { aniOs: '1', aniBlockId: b.id, aniHash: hash } },
  };
}

/** Returns the publish calendar, creating it if missing or no longer accessible. */
export async function ensureAppCalendar(ctx: PublishContext): Promise<CalendarLink> {
  const all = await ctx.links.list();
  const existing = all.find((l) => l.role === 'publish');
  if (existing) {
    try {
      await ctx.api.calendars.get({ calendarId: existing.calendarId });
      return existing;
    } catch (e) {
      const cls = classifyError(e);
      // 404: owner deleted it. 403 'other': not ours any more. Anything else (auth/network) propagates.
      if (cls !== 'notFound' && cls !== 'other') throw e;
      ctx.logger.warn('gcal: publish calendar missing, recreating', { calendarId: existing.calendarId });
      await ctx.links.remove(existing.calendarId);
    }
  }
  const { data } = await ctx.api.calendars.insert({
    requestBody: {
      summary: ctx.appCalendarName,
      description: 'Blocks published from Founder OS (one-way). Edits here are overwritten.',
      timeZone: ctx.timeZone,
    },
  });
  if (!data.id) throw new Error('Google did not return an id for the new calendar');
  const link: CalendarLink = {
    provider: 'google',
    calendarId: data.id,
    role: 'publish',
    summary: data.summary ?? ctx.appCalendarName,
    syncToken: null,
    lastSyncedAt: null,
    windowStart: null,
    windowEnd: null,
  };
  await ctx.links.upsert(link);
  ctx.logger.info('gcal: created publish calendar', { calendarId: data.id });
  return link;
}

async function listRemote(ctx: PublishContext, calendarId: string): Promise<calendar_v3.Schema$Event[]> {
  const out: calendar_v3.Schema$Event[] = [];
  let pageToken: string | undefined;
  do {
    const { data } = await ctx.api.events.list({
      calendarId,
      privateExtendedProperty: ['aniOs=1'],
      showDeleted: false,
      maxResults: 2500,
      ...(pageToken ? { pageToken } : {}),
    });
    out.push(...(data.items ?? []));
    pageToken = data.nextPageToken ?? undefined;
  } while (pageToken);
  return out;
}

/** Errors that must abort the whole run (and drive the sync chip) instead of failing one block. */
function isFatal(e: unknown): boolean {
  const c = classifyError(e);
  return c === 'auth' || c === 'config' || c === 'network' || c === 'rateLimit' || c === 'server';
}

export async function publishBlocks(ctx: PublishContext): Promise<PublishResult> {
  const cal = await ensureAppCalendar(ctx);
  const calendarId = cal.calendarId;
  const blocks = await ctx.blocks.listPublishableBlocks();
  const remote = await listRemote(ctx, calendarId);
  const remoteById = new Map(remote.filter((e) => e.id).map((e) => [e.id!, e]));

  const result: PublishResult = { calendarId, created: 0, updated: 0, deleted: 0, unchanged: 0, failed: [] };
  const wanted = new Set<string>();

  for (const b of blocks) {
    const eventId = eventIdForBlock(b.id);
    wanted.add(eventId);
    const hash = blockHash(b);
    const body = eventBody(b, eventId, hash);
    try {
      const existing = remoteById.get(eventId);
      if (existing) {
        if (existing.extendedProperties?.private?.aniHash === hash) result.unchanged++;
        else {
          await ctx.api.events.update({ calendarId, eventId, requestBody: body });
          result.updated++;
        }
      } else {
        try {
          await ctx.api.events.insert({ calendarId, requestBody: body });
          result.created++;
        } catch (e) {
          if (classifyError(e) !== 'conflict') throw e;
          // Already exists (e.g. crash before we stored it, or previously deleted): overwrite.
          await ctx.api.events.update({ calendarId, eventId, requestBody: body });
          result.updated++;
        }
      }
      if (b.externalEventId !== eventId) await ctx.blocks.setExternalEventId(b.id, eventId);
    } catch (e) {
      if (isFatal(e)) throw e;
      ctx.logger.warn('gcal: publish failed for block', { blockId: b.id, error: errorMessage(e) });
      result.failed.push({ blockId: b.id, error: errorMessage(e) });
    }
  }

  for (const ev of remote) {
    if (!ev.id || wanted.has(ev.id)) continue;
    try {
      await ctx.api.events.delete({ calendarId, eventId: ev.id });
    } catch (e) {
      const c = classifyError(e);
      if (c !== 'notFound' && c !== 'gone') {
        if (isFatal(e)) throw e;
        result.failed.push({
          blockId: ev.extendedProperties?.private?.aniBlockId ?? ev.id,
          error: errorMessage(e),
        });
        continue;
      }
    }
    result.deleted++;
    const blockId = ev.extendedProperties?.private?.aniBlockId;
    if (blockId) await ctx.blocks.setExternalEventId(blockId, null);
  }

  await ctx.links.upsert({ ...cal, lastSyncedAt: ctx.clock.now().toISOString() });
  return result;
}
