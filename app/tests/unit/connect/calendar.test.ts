import { afterEach, describe, expect, it } from 'vitest';
import { isNull } from 'drizzle-orm';
import { changeLog, planBlocks } from '@core/db/schema';
import { blockRepository, linksRepository } from '@core/calendar/appRepos';
import { createCalendarIntegration, setCalendarIntegration, stateFor } from '@core/calendar/integration';
import { expectOk, type TestEnv } from '../../helpers/db';
import { connectEnv } from './stubs';

let env: TestEnv;
afterEach(() => {
  setCalendarIntegration(null);
  env?.close();
});

const imported = {
  calendarId: 'primary',
  eventId: 'ev1',
  title: 'Recruiter screen',
  startAt: '2026-12-14T04:30:00.000Z',
  endAt: '2026-12-14T05:00:00.000Z',
  allDay: false,
  kind: 'meeting' as const,
  protected: true as const,
  calendarSource: 'google' as const,
  remoteUpdatedAt: null,
  htmlLink: null,
};

describe('Google Calendar repositories (actor system commands)', () => {
  it('upserts protected meeting blocks idempotently, without no-op change_log rows, and deletes', async () => {
    env = connectEnv();
    const repo = blockRepository(env.db, env.bus);
    await repo.upsertGoogleBlock(imported);
    await repo.upsertGoogleBlock(imported);
    const rows = env.db.select().from(planBlocks).where(isNull(planBlocks.deletedAt)).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: 'meeting',
      protected: true,
      calendarSource: 'google',
      externalEventId: 'ev1',
    });
    expect(env.db.select().from(changeLog).all()).toHaveLength(1);
    expect(env.db.select().from(changeLog).get()!.actor).toBe('system');
    await repo.upsertGoogleBlock({ ...imported, title: 'Recruiter screen (moved)' });
    expect(env.db.select().from(planBlocks).get()!.title).toBe('Recruiter screen (moved)');
    expect(await repo.listGoogleEventIds('primary')).toEqual(['ev1']);
    await repo.deleteGoogleBlock('primary', 'ev1');
    await repo.deleteGoogleBlock('primary', 'missing');
    expect(await repo.listGoogleEventIds('primary')).toEqual([]);
    // ⌘Z never picks system batches
    expect((await env.bus.run('undo', {})).ok).toBe(false);
  });

  it('lists publishable blocks and stores external ids; links round-trip', async () => {
    env = connectEnv();
    const b = expectOk(
      await env.bus.runRaw('create_block', {
        title: 'Deep work',
        startAt: '2026-12-14T04:30:00.000Z',
        endAt: '2026-12-14T06:30:00.000Z',
      }),
    ) as { id: string };
    env.sqlite.prepare('UPDATE plan_blocks SET publish_to_google = 1 WHERE id = ?').run(b.id);
    const repo = blockRepository(env.db, env.bus);
    expect((await repo.listPublishableBlocks()).map((x) => x.id)).toEqual([b.id]);
    await repo.setExternalEventId(b.id, 'g-1');
    await repo.setExternalEventId('nope', 'g-2');
    expect((await repo.listPublishableBlocks())[0]!.externalEventId).toBe('g-1');

    const links = linksRepository(env.db, env.bus);
    const link = {
      provider: 'google' as const,
      calendarId: 'work',
      role: 'read' as const,
      summary: 'Work',
      syncToken: 't1',
      lastSyncedAt: null,
      windowStart: null,
      windowEnd: null,
    };
    await links.upsert(link);
    await links.upsert({ ...link, syncToken: 't2' });
    expect((await links.get('work'))!.syncToken).toBe('t2');
    await links.remove('work');
    expect(await links.list()).toEqual([]);
    await links.upsert(link);
    expect(await links.list()).toHaveLength(1);
  });

  it('validates internal command input', async () => {
    env = connectEnv();
    expect(
      (
        await env.bus.run('calendar_upsert_google_block', {
          calendarId: '',
          eventId: 'x',
          title: 't',
          startAt: 'bad',
          endAt: 'bad',
        })
      ).ok,
    ).toBe(false);
  });
});

describe('sync chip', () => {
  it('maps scheduler states to the Timeline chip', () => {
    const now = new Date('2026-12-14T10:00:00Z');
    expect(stateFor(null, false, now)).toMatchObject({ state: 'not_configured', configured: false });
    expect(
      stateFor({ kind: 'ok', lastSyncedAt: '2026-12-14T09:58:00Z', syncing: false }, true, now),
    ).toMatchObject({
      state: 'synced',
      label: 'Synced 2m ago',
    });
    expect(stateFor({ kind: 'offline', lastSyncedAt: null, syncing: false }, true, now).label).toBe(
      'Offline',
    );
    expect(
      stateFor({ kind: 'auth_error', lastSyncedAt: null, message: 'x', syncing: false }, true, now),
    ).toMatchObject({
      state: 'error',
      label: 'Error — Reconnect',
      action: 'reconnect',
    });
  });

  it('get_sync_status works with and without the integration; actions need configuration', async () => {
    env = connectEnv();
    expect(expectOk(await env.bus.run('get_sync_status', {})).state).toBe('not_configured');
    expect((await env.bus.run('calendar_action', { action: 'sync_now' })).ok).toBe(false);
    const integration = createCalendarIntegration({
      db: env.db,
      bus: env.bus,
      events: env.events,
      openExternal: () => {},
    });
    setCalendarIntegration(integration);
    await integration.reload();
    const res = await env.bus.run('calendar_action', { action: 'connect' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('not_configured');
    expectOk(
      await env.bus.run('set_preference', {
        key: 'google.client_id',
        value: 'abc.apps.googleusercontent.com',
      }),
    );
    env.platform.secrets.set('google.client_secret', 'shh');
    await integration.reload();
    const st = expectOk(await env.bus.run('get_sync_status', {}));
    expect(st.configured).toBe(true);
    expect(st.state).toBe('disconnected');
    integration.stop();
  });
});
