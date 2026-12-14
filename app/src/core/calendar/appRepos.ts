/**
 * The Google module's repositories on top of the app: every write is a command run as actor `system` (validated,
 * change-logged, never picked by ⌘Z, and no-op updates write nothing), reads go straight to Drizzle.
 */
import { and, eq, isNull } from 'drizzle-orm';
import type { CommandBus } from '../bus/bus';
import type { Db } from '../db/client';
import { calendarLinks, planBlocks, projects } from '../db/schema';
import type { BlockRepository, CalendarLink, CalendarLinksRepository } from './types';

async function sys(bus: CommandBus, name: string, input: unknown): Promise<void> {
  const res = await bus.runRaw(name, input, { actor: 'system' });
  if (!res.ok) throw new Error(`${name} failed: ${res.error.code}: ${res.error.message}`);
}

export function blockRepository(db: Db, bus: CommandBus): BlockRepository {
  return {
    upsertGoogleBlock: (b) =>
      sys(bus, 'calendar_upsert_google_block', {
        calendarId: b.calendarId,
        eventId: b.eventId,
        title: b.title,
        startAt: b.startAt,
        endAt: b.endAt,
      }),
    deleteGoogleBlock: (calendarId, eventId) =>
      sys(bus, 'calendar_delete_google_block', { calendarId, eventId }),
    listGoogleEventIds: (calendarId) =>
      db
        .select({ e: planBlocks.externalEventId })
        .from(planBlocks)
        .where(
          and(
            isNull(planBlocks.deletedAt),
            isNull(planBlocks.supersededBy),
            eq(planBlocks.calendarSource, 'google'),
            eq(planBlocks.externalCalendarId, calendarId),
          ),
        )
        .all()
        .map((r) => r.e)
        .filter((e): e is string => !!e),
    listPublishableBlocks() {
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
            eq(planBlocks.calendarSource, 'local'),
            eq(planBlocks.publishToGoogle, true),
          ),
        )
        .all()
        .map((b) => ({
          id: b.id,
          title: b.title,
          startAt: b.startAt,
          endAt: b.endAt,
          description: b.projectId ? (names.get(b.projectId) ?? null) : null,
          externalEventId: b.externalEventId,
        }));
    },
    setExternalEventId: (blockId, eventId) =>
      sys(bus, 'calendar_set_external_event_id', { blockId, eventId }),
  };
}

const toLink = (r: typeof calendarLinks.$inferSelect): CalendarLink => ({
  provider: 'google',
  calendarId: r.calendarId,
  role: r.role,
  summary: r.summary,
  syncToken: r.syncToken,
  lastSyncedAt: r.lastSyncedAt,
  windowStart: r.windowStart,
  windowEnd: r.windowEnd,
});

export function linksRepository(db: Db, bus: CommandBus): CalendarLinksRepository {
  const live = () =>
    db
      .select()
      .from(calendarLinks)
      .where(and(isNull(calendarLinks.deletedAt), eq(calendarLinks.provider, 'google')));
  return {
    list: () => live().all().map(toLink),
    get(calendarId) {
      const r = live()
        .all()
        .find((x) => x.calendarId === calendarId);
      return r ? toLink(r) : null;
    },
    upsert: (link) => sys(bus, 'calendar_upsert_link', link),
    remove: (calendarId) => sys(bus, 'calendar_remove_link', { calendarId }),
  };
}
