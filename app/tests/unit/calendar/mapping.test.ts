import { describe, expect, it } from 'vitest';
import { mapEvent, type MapOptions } from '@core/calendar/mapping.js';

const opts = (o: Partial<MapOptions> = {}): MapOptions => ({
  allDay: 'skip',
  skipDeclined: true,
  timeZone: 'Asia/Kolkata',
  windowStart: new Date('2026-12-07T00:00:00Z'),
  windowEnd: new Date('2027-02-12T00:00:00Z'),
  ...o,
});

describe('mapEvent', () => {
  it('maps a timed event with an offset to UTC ISO as a protected meeting', () => {
    const r = mapEvent(
      'cal',
      {
        id: 'e1',
        summary: 'Standup',
        start: { dateTime: '2026-12-14T10:00:00+05:30' },
        end: { dateTime: '2026-12-14T10:30:00+05:30' },
      },
      opts(),
    );
    expect(r).toMatchObject({
      action: 'upsert',
      block: {
        calendarId: 'cal',
        eventId: 'e1',
        title: 'Standup',
        startAt: '2026-12-14T04:30:00.000Z',
        endAt: '2026-12-14T05:00:00.000Z',
        kind: 'meeting',
        protected: true,
        calendarSource: 'google',
        allDay: false,
      },
    });
  });

  it('interprets a dateTime without offset in the event time zone', () => {
    const r = mapEvent(
      'cal',
      {
        id: 'e',
        start: { dateTime: '2026-12-14T09:00:00', timeZone: 'Europe/London' },
        end: { dateTime: '2026-12-14T10:00:00', timeZone: 'Europe/London' },
      },
      opts(),
    );
    expect(r.action === 'upsert' && r.block.startAt).toBe('2026-12-14T09:00:00.000Z');
  });

  it('skips all-day events by default', () => {
    const r = mapEvent(
      'cal',
      { id: 'a', start: { date: '2026-12-15' }, end: { date: '2026-12-16' } },
      opts(),
    );
    expect(r).toEqual({ action: 'delete', reason: 'all-day' });
  });

  it('maps all-day events to local midnight..midnight in the owner zone when allDay=block', () => {
    const r = mapEvent(
      'cal',
      { id: 'a', summary: 'Holiday', start: { date: '2026-12-15' }, end: { date: '2026-12-17' } },
      opts({ allDay: 'block' }),
    );
    expect(r).toMatchObject({
      action: 'upsert',
      block: { allDay: true, startAt: '2026-12-14T18:30:00.000Z', endAt: '2026-12-16T18:30:00.000Z' },
    });
  });

  it('treats cancelled, declined, working-location and out-of-window events as deletions', () => {
    const base = {
      id: 'x',
      start: { dateTime: '2026-12-14T10:00:00Z' },
      end: { dateTime: '2026-12-14T11:00:00Z' },
    };
    expect(mapEvent('c', { ...base, status: 'cancelled' }, opts())).toEqual({
      action: 'delete',
      reason: 'cancelled',
    });
    expect(
      mapEvent('c', { ...base, attendees: [{ self: true, responseStatus: 'declined' }] }, opts()),
    ).toEqual({ action: 'delete', reason: 'declined' });
    expect(
      mapEvent(
        'c',
        { ...base, attendees: [{ self: true, responseStatus: 'declined' }] },
        opts({ skipDeclined: false }),
      ).action,
    ).toBe('upsert');
    expect(mapEvent('c', { ...base, eventType: 'workingLocation' }, opts())).toEqual({
      action: 'delete',
      reason: 'ignored-type',
    });
    expect(
      mapEvent(
        'c',
        { ...base, start: { dateTime: '2027-03-01T10:00:00Z' }, end: { dateTime: '2027-03-01T11:00:00Z' } },
        opts(),
      ),
    ).toEqual({ action: 'delete', reason: 'out-of-window' });
  });

  it('uses "Busy" for events without a visible title', () => {
    const r = mapEvent(
      'c',
      {
        id: 'p',
        visibility: 'private',
        start: { dateTime: '2026-12-14T10:00:00Z' },
        end: { dateTime: '2026-12-14T11:00:00Z' },
      },
      opts(),
    );
    expect(r.action === 'upsert' && r.block.title).toBe('Busy');
  });
});
