/**
 * End-to-end over real HTTP: real google-auth-library + @googleapis/calendar talking to a local fake of
 * oauth2.googleapis.com/token and www.googleapis.com/calendar/v3.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createCalendarApiFactory } from '@core/calendar/api.js';
import { createGoogleCalendar, type GoogleCalendar } from '@core/calendar/service.js';
import { FakeClock, MemoryBlocks, MemoryLinks, MemorySecrets, silentLogger } from './fakes.js';

let server: Server;
let base = '';
const log: string[] = [];
const authHeaders: string[] = [];

const ev = (id: string, h: number, extra: Record<string, unknown> = {}) => ({
  id,
  status: 'confirmed',
  summary: `Meet ${id}`,
  start: { dateTime: `2026-12-15T${String(h).padStart(2, '0')}:00:00+05:30` },
  end: { dateTime: `2026-12-15T${String(h + 1).padStart(2, '0')}:00:00+05:30` },
  ...extra,
});

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const url = new URL(req.url!, 'http://x');
      log.push(`${req.method} ${url.pathname}${url.search}`);
      const json = (status: number, data: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
      };
      if (url.pathname === '/token') {
        const form = new URLSearchParams(body);
        if (form.get('refresh_token') === 'revoked')
          return json(400, {
            error: 'invalid_grant',
            error_description: 'Token has been expired or revoked.',
          });
        return json(200, { access_token: 'at-123', expires_in: 3600, token_type: 'Bearer' });
      }
      if (url.pathname === '/revoke') return json(200, {});
      authHeaders.push(String(req.headers.authorization));
      if (url.pathname === '/calendar/v3/users/me/calendarList') {
        return json(200, {
          items: [
            { id: 'team@example.com', summary: 'Team' },
            { id: 'me@example.com', summary: 'Me', primary: true },
          ],
        });
      }
      if (url.pathname === '/calendar/v3/calendars/me%40example.com/events') {
        const q = url.searchParams;
        if (q.get('syncToken') === 'stale')
          return json(410, {
            error: {
              code: 410,
              message: 'Sync token is no longer valid',
              errors: [{ reason: 'fullSyncRequired' }],
            },
          });
        if (q.get('syncToken') === 'tok1')
          return json(200, { items: [{ id: 'a', status: 'cancelled' }], nextSyncToken: 'tok2' });
        if (q.get('syncToken')) return json(200, { items: [], nextSyncToken: q.get('syncToken') });
        expect(q.get('singleEvents')).toBe('true');
        expect(q.get('timeMin')).toBeTruthy();
        if (!q.get('pageToken')) return json(200, { items: [ev('a', 10)], nextPageToken: 'p2' });
        return json(200, {
          items: [ev('b', 12), { id: 'hol', start: { date: '2026-12-25' }, end: { date: '2026-12-26' } }],
          nextSyncToken: 'tok1',
        });
      }
      json(404, { error: { code: 404, message: 'Not Found', errors: [{ reason: 'notFound' }] } });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

afterAll(() => new Promise<void>((r) => server.close(() => r())));

let secrets: MemorySecrets;
let blocks: MemoryBlocks;
let links: MemoryLinks;

async function make(opts: { tokenUrl?: string; rootUrl?: string } = {}): Promise<GoogleCalendar> {
  return createGoogleCalendar({
    secrets,
    getClientCredentials: () => ({ clientId: 'cid', clientSecret: 'sec' }),
    openExternal: () => {},
    clock: new FakeClock(new Date('2026-12-14T06:00:00Z')),
    blocks,
    links,
    logger: silentLogger,
    getTimeZone: () => 'Asia/Kolkata',
    apiFactory: createCalendarApiFactory({ rootUrl: opts.rootUrl ?? base, retry: false, timeoutMs: 2_000 }),
    oauthEndpoints: { oauth2TokenUrl: opts.tokenUrl ?? `${base}token`, oauth2RevokeUrl: `${base}revoke` },
  });
}

beforeEach(() => {
  secrets = new MemorySecrets();
  secrets.set('google.refreshToken', 'rt-good');
  blocks = new MemoryBlocks();
  links = new MemoryLinks();
  log.length = 0;
  authHeaders.length = 0;
});

describe('GoogleCalendar over HTTP', () => {
  it('lists calendars, full-syncs with pagination, then applies incremental cancellations', async () => {
    const gc = await make();
    const cals = await gc.listCalendars();
    expect(cals.map((c) => [c.id, c.primary])).toEqual([
      ['me@example.com', true],
      ['team@example.com', false],
    ]);

    await gc.setSelectedCalendars(['me@example.com']);
    expect(gc.scheduler.getChip().label).toBe('Not synced yet');
    await gc.scheduler.syncNow();
    expect(gc.scheduler.getChip().label).toBe('Synced just now');
    expect(blocks.blocksFor('me@example.com').map((b) => [b.eventId, b.startAt])).toEqual([
      ['a', '2026-12-15T04:30:00.000Z'],
      ['b', '2026-12-15T06:30:00.000Z'],
    ]); // all-day 'hol' skipped
    expect(links.get('me@example.com')!.syncToken).toBe('tok1');
    expect(authHeaders.every((h) => h === 'Bearer at-123')).toBe(true);
    expect(links.list().some((l) => l.role === 'publish')).toBe(false); // nothing to publish -> no calendar created

    const r = await gc.syncAll();
    expect(r.read[0]).toMatchObject({ mode: 'incremental', deleted: 1 });
    expect(blocks.blocksFor('me@example.com').map((b) => b.eventId)).toEqual(['b']);
  });

  it('410 Gone on incremental -> full resync', async () => {
    const gc = await make();
    await gc.setSelectedCalendars(['me@example.com']);
    const l = links.get('me@example.com')!;
    links.upsert({
      ...l,
      syncToken: 'stale',
      windowStart: '2026-12-07T06:00:00.000Z',
      windowEnd: '2027-02-12T06:00:00.000Z',
    });
    const r = await gc.syncRead();
    expect(r.read[0]).toMatchObject({ mode: 'full', resynced: true, upserted: 2 });
    expect(log.filter((x) => x.includes('/events'))).toHaveLength(3);
  });

  it('revoked refresh token (invalid_grant) -> "Error — Reconnect"', async () => {
    secrets.set('google.refreshToken', 'revoked');
    const gc = await make();
    await gc.setSelectedCalendars(['me@example.com']);
    await gc.scheduler.syncNow();
    expect(gc.scheduler.getChip()).toMatchObject({ label: 'Error — Reconnect', action: 'reconnect' });
  });

  it('unreachable Google -> "Offline"', async () => {
    const dead = 'http://127.0.0.1:9/'; // discard port: connection refused
    const gc = await make({ tokenUrl: `${dead}token`, rootUrl: dead });
    await gc.setSelectedCalendars(['me@example.com']);
    await gc.scheduler.syncNow();
    expect(gc.scheduler.getStatus().kind).toBe('offline');
    expect(gc.scheduler.getChip().label).toBe('Offline');
  });

  it('not connected -> "Not connected"; disconnect clears sync tokens', async () => {
    const gc = await make();
    await gc.setSelectedCalendars(['me@example.com']);
    await gc.scheduler.syncNow();
    expect(await gc.disconnect()).toEqual({ revoked: true });
    expect(log.some((x) => x.startsWith('POST /revoke'))).toBe(true);
    expect(await gc.isConnected()).toBe(false);
    expect(links.get('me@example.com')!.syncToken).toBeNull();
    expect(gc.scheduler.getChip().label).toBe('Not connected');
  });

  it('deselecting a calendar removes its imported blocks', async () => {
    const gc = await make();
    await gc.setSelectedCalendars(['me@example.com']);
    await gc.syncAll();
    expect(blocks.blocksFor('me@example.com')).toHaveLength(2);
    await gc.setSelectedCalendars([]);
    expect(blocks.blocksFor('me@example.com')).toHaveLength(0);
    expect(links.list()).toEqual([]);
  });
});
