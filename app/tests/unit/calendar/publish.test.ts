import { beforeEach, describe, expect, it } from 'vitest';
import { blockHash, eventIdForBlock, publishBlocks, type PublishContext } from '@core/calendar/publish.js';
import { FakeClock, FakeGoogle, MemoryBlocks, MemoryLinks, httpError, silentLogger } from './fakes.js';

let g: FakeGoogle;
let blocks: MemoryBlocks;
let links: MemoryLinks;
let ctx: PublishContext;

const add = (id: string, start: string, title = `Block ${id}`) =>
  blocks.local.set(id, {
    id,
    title,
    startAt: start,
    endAt: new Date(Date.parse(start) + 3_600_000).toISOString(),
  });

beforeEach(() => {
  g = new FakeGoogle();
  g.addCalendar('primary@example.com');
  blocks = new MemoryBlocks();
  links = new MemoryLinks();
  ctx = {
    api: g,
    blocks,
    links,
    clock: new FakeClock(new Date('2026-12-14T06:00:00Z')),
    logger: silentLogger,
    timeZone: 'Asia/Kolkata',
    appCalendarName: 'Founder OS',
  };
});

describe('publish', () => {
  it('event ids are deterministic and valid base32hex', () => {
    const id = eventIdForBlock('01JF0000000000000000000000');
    expect(id).toBe(eventIdForBlock('01JF0000000000000000000000'));
    expect(id).toMatch(/^[a-v0-9]{5,1024}$/);
    expect(id).not.toBe(eventIdForBlock('01JF0000000000000000000001'));
  });

  it('creates the Founder OS calendar once and publishes blocks', async () => {
    add('b1', '2026-12-15T04:00:00.000Z');
    add('b2', '2026-12-15T06:00:00.000Z');
    const r = await publishBlocks(ctx);
    expect(r).toMatchObject({ created: 2, updated: 0, deleted: 0, unchanged: 0, failed: [] });
    const pub = links.list().find((l) => l.role === 'publish')!;
    expect(g.cals.get(pub.calendarId)!.summary).toBe('Founder OS');
    expect(
      g
        .liveEvents(pub.calendarId)
        .map((e) => e.summary)
        .sort(),
    ).toEqual(['Block b1', 'Block b2']);
    expect(blocks.externalIds.get('b1')).toBe(eventIdForBlock('b1'));

    await publishBlocks(ctx);
    expect(g.calls.filter((c) => c === 'calendars.insert')).toHaveLength(1);
  });

  it('is idempotent: a second run with no changes writes nothing', async () => {
    add('b1', '2026-12-15T04:00:00.000Z');
    await publishBlocks(ctx);
    g.calls = [];
    const r = await publishBlocks(ctx);
    expect(r).toMatchObject({ created: 0, updated: 0, deleted: 0, unchanged: 1 });
    expect(g.writes()).toEqual([]);
  });

  it('updates changed blocks and deletes unpublished ones', async () => {
    add('b1', '2026-12-15T04:00:00.000Z');
    add('b2', '2026-12-15T06:00:00.000Z');
    await publishBlocks(ctx);
    add('b1', '2026-12-15T05:00:00.000Z', 'Deep work');
    blocks.local.delete('b2');
    const r = await publishBlocks(ctx);
    expect(r).toMatchObject({ created: 0, updated: 1, deleted: 1 });
    const cal = links.list().find((l) => l.role === 'publish')!.calendarId;
    const live = g.liveEvents(cal);
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ summary: 'Deep work', start: { dateTime: '2026-12-15T05:00:00.000Z' } });
    expect(live[0]!.extendedProperties!.private!.aniHash).toBe(blockHash(blocks.local.get('b1')!));
    expect(blocks.externalIds.get('b2')).toBeNull();
  });

  it('recovers from a crash/duplicate: insert 409 becomes an update (no duplicate event)', async () => {
    add('b1', '2026-12-15T04:00:00.000Z');
    await publishBlocks(ctx);
    blocks.local.delete('b1');
    await publishBlocks(ctx); // event now cancelled at Google, id still reserved
    add('b1', '2026-12-15T04:00:00.000Z');
    const r = await publishBlocks(ctx);
    expect(r).toMatchObject({ created: 0, updated: 1 });
    const cal = links.list().find((l) => l.role === 'publish')!.calendarId;
    expect(g.liveEvents(cal)).toHaveLength(1);
  });

  it('recreates the publish calendar if the owner deleted it', async () => {
    add('b1', '2026-12-15T04:00:00.000Z');
    await publishBlocks(ctx);
    const first = links.list().find((l) => l.role === 'publish')!.calendarId;
    g.cals.delete(first);
    const r = await publishBlocks(ctx);
    expect(r.calendarId).not.toBe(first);
    expect(r.created).toBe(1);
    expect(links.list().filter((l) => l.role === 'publish')).toHaveLength(1);
  });

  it('records per-block failures but aborts on network/auth errors', async () => {
    add('b1', '2026-12-15T04:00:00.000Z');
    add('b2', '2026-12-15T06:00:00.000Z');
    await publishBlocks(ctx); // create calendar
    add('b1', '2026-12-15T07:00:00.000Z', 'changed');
    const origUpdate = g.events.update;
    g.events.update = async () => {
      throw httpError(400, { error: { errors: [{ reason: 'invalid' }] } });
    };
    const r = await publishBlocks(ctx);
    expect(r.failed).toEqual([{ blockId: 'b1', error: 'HTTP 400' }]);
    expect(r.unchanged).toBe(1);

    g.events.update = async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    };
    await expect(publishBlocks(ctx)).rejects.toThrow('fetch failed');
    g.events.update = origUpdate;
  });
});
