/** Google event -> plan block mapping. Pure functions. */
import { fromZonedTime } from 'date-fns-tz';
import type { calendar_v3 } from './api.js';
import type { ImportedBlock } from './types.js';

export interface MapOptions {
  allDay: 'skip' | 'block';
  skipDeclined: boolean;
  timeZone: string;
  /** Only events overlapping [windowStart, windowEnd) are kept. */
  windowStart: Date;
  windowEnd: Date;
}

export type MapResult =
  | { action: 'upsert'; block: ImportedBlock }
  | {
      action: 'delete';
      reason: 'cancelled' | 'declined' | 'all-day' | 'ignored-type' | 'out-of-window' | 'invalid';
    };

const IGNORED_TYPES = new Set(['workingLocation', 'birthday']);

function toUtcIso(
  t: calendar_v3.Schema$EventDateTime | undefined,
  timeZone: string,
): { iso: string; allDay: boolean } | null {
  if (!t) return null;
  if (t.dateTime) {
    // RFC3339 with an offset (or Z). If Google ever omits the offset, interpret in the event's / owner's zone.
    const hasOffset = /([zZ]|[+-]\d\d:?\d\d)$/.test(t.dateTime);
    const d = hasOffset ? new Date(t.dateTime) : fromZonedTime(t.dateTime, t.timeZone ?? timeZone);
    return Number.isNaN(d.getTime()) ? null : { iso: d.toISOString(), allDay: false };
  }
  if (t.date) {
    // All-day: a floating calendar date. Anchor to local midnight in the owner's zone.
    const d = fromZonedTime(`${t.date}T00:00:00`, timeZone);
    return Number.isNaN(d.getTime()) ? null : { iso: d.toISOString(), allDay: true };
  }
  return null;
}

export function mapEvent(calendarId: string, ev: calendar_v3.Schema$Event, opts: MapOptions): MapResult {
  if (ev.status === 'cancelled') return { action: 'delete', reason: 'cancelled' };
  if (ev.eventType && IGNORED_TYPES.has(ev.eventType)) return { action: 'delete', reason: 'ignored-type' };
  if (opts.skipDeclined && ev.attendees?.some((a) => a.self && a.responseStatus === 'declined')) {
    return { action: 'delete', reason: 'declined' };
  }
  const start = toUtcIso(ev.start, opts.timeZone);
  const end = toUtcIso(ev.end, opts.timeZone);
  if (!ev.id || !start || !end || end.iso <= start.iso) return { action: 'delete', reason: 'invalid' };
  const allDay = start.allDay;
  if (allDay && opts.allDay === 'skip') return { action: 'delete', reason: 'all-day' };
  if (end.iso <= opts.windowStart.toISOString() || start.iso >= opts.windowEnd.toISOString()) {
    return { action: 'delete', reason: 'out-of-window' };
  }
  return {
    action: 'upsert',
    block: {
      calendarId,
      eventId: ev.id,
      title: ev.summary?.trim() || 'Busy',
      startAt: start.iso,
      endAt: end.iso,
      allDay,
      kind: 'meeting',
      protected: true,
      calendarSource: 'google',
      remoteUpdatedAt: ev.updated ? new Date(ev.updated).toISOString() : null,
      htmlLink: ev.htmlLink ?? null,
    },
  };
}
