import { beforeEach, describe, expect, it } from 'vitest';
import { syncCalendar, type ReadSyncContext } from '@core/calendar/readSync.js';
import {
  FakeClock,
  FakeGoogle,
  MemoryBlocks,
  MemoryLinks,
  httpError,
  readLink,
  silentLogger,
  timed,
} from './fakes.js';

const CAL = 'primary@example.com';
let g: FakeGoogle;
let blocks: MemoryBlocks;
let links: MemoryLinks;
let clock: FakeClock;
let ctx: ReadSyncContext;

const sync = async () => syncCalendar(ctx, links.get(CAL)!);

beforeEach(() => {
  g = new FakeGoogle();
  g.addCalendar(CAL);
  blocks = new MemoryBlocks();
  links = new MemoryLinks();
  links.upsert(readLink(CAL));
  clock = new FakeClock(new Date('2026-12-14T06:00:00Z'));
  ctx = {
    api: g,
    blocks,
    links,
    clock,
    logger: silentLogger,
    timeZone: 'Asia/Kolkata',
    windowPastDays: 7,
    windowFutureDays: 60,
    windowRollMs: 24 * 3_600_000,
    allDay: 'skip',
    skipDeclined: true,
    pageSize: 2,
  };
});

describe('read sync', () => {
  it('full sync paginates, imports the window and stores the sync token', async () => {
    for (let i = 0; i < 5; i++)
      g.put(CAL, timed(`e${i}`, `2026-12-1${5 + i}T10:00:00Z`, `2026-12-1${5 + i}T11:00:00Z`));
    g.put(CAL, timed('old', '2026-11-01T10:00:00Z', '2026-11-01T11:00:00Z')); // outside window
    const r = await sync();
    expect(r).toMatchObject({ mode: 'full', upserted: 5, deleted: 0, resynced: false });
    expect(g.calls.filter((c) => c === 'events.list')).toHaveLength(3); // 5 items, page size 2
    expect(blocks.blocksFor(CAL).map((b) => b.eventId)).toEqual(['e0', 'e1', 'e2', 'e3', 'e4']);
    const link = links.get(CAL)!;
    expect(link.syncToken).toMatch(/^tok-/);
    expect(link.windowStart).toBe('2026-12-07T06:00:00.000Z');
    expect(link.windowEnd).toBe('2027-02-12T06:00:00.000Z');
    expect(link.lastSyncedAt).toBe('2026-12-14T06:00:00.000Z');
  });

  it('incremental sync applies only changes: create, update, cancel', async () => {
    g.put(CAL, timed('a', '2026-12-15T10:00:00Z', '2026-12-15T11:00:00Z'));
    g.put(CAL, timed('b', '2026-12-16T10:00:00Z', '2026-12-16T11:00:00Z'));
    await sync();

    g.put(CAL, timed('a', '2026-12-15T12:00:00Z', '2026-12-15T13:00:00Z', { summary: 'Moved' }));
    g.cancel(CAL, 'b');
    g.put(CAL, timed('c', '2026-12-17T10:00:00Z', '2026-12-17T11:00:00Z'));
    const tokenBefore = links.get(CAL)!.syncToken;
    const r = await sync();

    expect(r).toMatchObject({ mode: 'incremental', upserted: 2, deleted: 1 });
    expect(blocks.blocksFor(CAL).map((b) => [b.eventId, b.title, b.startAt])).toEqual([
      ['a', 'Moved', '2026-12-15T12:00:00.000Z'],
      ['c', 'Event c', '2026-12-17T10:00:00.000Z'],
    ]);
    expect(links.get(CAL)!.syncToken).not.toBe(tokenBefore);

    // Nothing changed -> nothing applied.
    expect(await sync()).toMatchObject({ mode: 'incremental', upserted: 0, deleted: 0 });
  });

  it('cancelling a recurring series removes its expanded instances', async () => {
    g.put(
      CAL,
      timed('rec_20261215T100000Z', '2026-12-15T10:00:00Z', '2026-12-15T10:30:00Z', {
        recurringEventId: 'rec',
      }),
    );
    g.put(
      CAL,
      timed('rec_20261216T100000Z', '2026-12-16T10:00:00Z', '2026-12-16T10:30:00Z', {
        recurringEventId: 'rec',
      }),
    );
    g.put(CAL, timed('other', '2026-12-16T12:00:00Z', '2026-12-16T13:00:00Z'));
    await sync();
    g.cancel(CAL, 'rec'); // master cancelled; Google may report only the master
    await sync();
    expect(blocks.blocksFor(CAL).map((b) => b.eventId)).toEqual(['other']);
  });

  it('410 Gone triggers a full resync that also removes stale blocks', async () => {
    g.put(CAL, timed('keep', '2026-12-15T10:00:00Z', '2026-12-15T11:00:00Z'));
    g.put(CAL, timed('gone', '2026-12-16T10:00:00Z', '2026-12-16T11:00:00Z'));
    await sync();
    g.expiredTokens.add(links.get(CAL)!.syncToken!);
    // Deleted while our token was invalid; the full resync won't see it and must remove it locally.
    g.cals.get(CAL)!.events.delete('gone');
    g.put(CAL, timed('new', '2026-12-18T10:00:00Z', '2026-12-18T11:00:00Z'));

    const r = await sync();
    expect(r).toMatchObject({ mode: 'full', resynced: true, upserted: 2, deleted: 1 });
    expect(blocks.blocksFor(CAL).map((b) => b.eventId)).toEqual(['keep', 'new']);
    expect(g.expiredTokens.has(links.get(CAL)!.syncToken!)).toBe(false);
  });

  it('does not save the sync token if a later page fails, so the run is repeated', async () => {
    for (let i = 0; i < 4; i++)
      g.put(CAL, timed(`e${i}`, `2026-12-1${5 + i}T10:00:00Z`, `2026-12-1${5 + i}T11:00:00Z`));
    g.failListOnCall = { n: 2, error: httpError(503) };
    await expect(sync()).rejects.toThrow('HTTP 503');
    expect(links.get(CAL)!.syncToken).toBeNull();
    await sync();
    expect(blocks.blocksFor(CAL)).toHaveLength(4);
    expect(links.get(CAL)!.syncToken).not.toBeNull();
  });

  it('skips all-day events by default and imports them in block mode', async () => {
    g.put(CAL, { id: 'hol', summary: 'Holiday', start: { date: '2026-12-25' }, end: { date: '2026-12-26' } });
    g.put(CAL, timed('m', '2026-12-15T10:00:00Z', '2026-12-15T11:00:00Z'));
    await sync();
    expect(blocks.blocksFor(CAL).map((b) => b.eventId)).toEqual(['m']);

    ctx.allDay = 'block';
    links.upsert({ ...links.get(CAL)!, syncToken: null }); // setting change -> caller forces full sync
    await sync();
    const hol = blocks.blocksFor(CAL).find((b) => b.eventId === 'hol')!;
    expect(hol).toMatchObject({
      allDay: true,
      startAt: '2026-12-24T18:30:00.000Z',
      endAt: '2026-12-25T18:30:00.000Z',
    });
  });

  it('rolls the window forward with a full sync once a day', async () => {
    g.put(CAL, timed('early', '2026-12-08T10:00:00Z', '2026-12-08T11:00:00Z'));
    await sync();
    expect(blocks.blocksFor(CAL)).toHaveLength(1);
    clock.advance(2 * 86_400_000);
    const r = await sync();
    expect(r.mode).toBe('full');
    expect(blocks.blocksFor(CAL)).toHaveLength(0); // now older than 7 days
    expect(links.get(CAL)!.windowStart).toBe('2026-12-09T06:00:00.000Z');
  });

  it('propagates auth errors untouched', async () => {
    g.failQueue.push(httpError(401, { error: { code: 401, status: 'UNAUTHENTICATED' } }));
    await expect(sync()).rejects.toThrow('HTTP 401');
    expect(links.get(CAL)!.syncToken).toBeNull();
  });
});
