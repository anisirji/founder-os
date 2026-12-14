/** Facade wiring auth, calendar list, read sync, publish and the scheduler together. */
import { defaultCalendarApiFactory, type CalendarApi, type CalendarApiFactory } from './api.js';
import type { OAuth2ClientOptions } from 'google-auth-library';
import { classifyError, errorMessage } from './errors.js';
import { GoogleAuth, type ConnectOptions, type ConnectResult } from './oauth.js';
import { publishBlocks, type PublishContext, type PublishResult } from './publish.js';
import { purgeCalendar, syncCalendar, type CalendarSyncResult, type ReadSyncContext } from './readSync.js';
import { createSyncScheduler, type SyncScheduler, type TimerApi } from './scheduler.js';
import type { CalendarLink, GoogleCalendarDeps, GoogleCalendarOptions } from './types.js';

export interface GoogleCalendarInfo {
  id: string;
  summary: string;
  description: string | null;
  primary: boolean;
  accessRole: string | null;
  backgroundColor: string | null;
  timeZone: string | null;
  /** Selected for import into Founder OS. */
  selected: boolean;
  /** This is the dedicated "Founder OS" publish calendar (never imported). */
  isAppCalendar: boolean;
}

export interface SyncRunResult {
  read: CalendarSyncResult[];
  /** Per-calendar failures that did not abort the run (e.g. calendar unsubscribed -> 404). */
  readFailures: { calendarId: string; error: string }[];
  publish: PublishResult | null;
}

export interface GoogleCalendar {
  connect(opts?: ConnectOptions): Promise<ConnectResult>;
  disconnect(): Promise<{ revoked: boolean }>;
  isConnected(): Promise<boolean>;
  listCalendars(): Promise<GoogleCalendarInfo[]>;
  getSelectedCalendarIds(): Promise<string[]>;
  /** Replace the import selection. Deselected calendars have their imported blocks removed. */
  setSelectedCalendars(ids: string[]): Promise<void>;
  /** Read-sync every selected calendar. */
  syncRead(): Promise<Pick<SyncRunResult, 'read' | 'readFailures'>>;
  /** Publish local publishable blocks to the "Founder OS" calendar. */
  publish(): Promise<PublishResult>;
  /** Read + publish (what the scheduler runs). */
  syncAll(): Promise<SyncRunResult>;
  /** Drop all sync tokens so the next run is a full sync (call after changing window / all-day settings). */
  forceFullResync(): Promise<void>;
  scheduler: SyncScheduler;
}

export interface CreateGoogleCalendarParams extends GoogleCalendarDeps {
  options?: GoogleCalendarOptions;
  /** Override for tests. Defaults to @googleapis/calendar. */
  apiFactory?: CalendarApiFactory;
  /** Override Google OAuth endpoints (tests only). */
  oauthEndpoints?: OAuth2ClientOptions['endpoints'];
  scheduler?: { intervalMs?: number; minGapMs?: number; timers?: TimerApi };
}

export async function createGoogleCalendar(p: CreateGoogleCalendarParams): Promise<GoogleCalendar> {
  const o = p.options ?? {};
  const cfg = {
    windowPastDays: o.windowPastDays ?? 7,
    windowFutureDays: o.windowFutureDays ?? 60,
    allDay: o.allDay ?? 'skip',
    skipDeclined: o.skipDeclined ?? true,
    windowRollMs: o.windowRollMs ?? 24 * 3_600_000,
    appCalendarName: o.appCalendarName ?? 'Founder OS',
  } as const;
  const auth = new GoogleAuth(p, {
    ...(o.secretKeys?.refreshToken ? { refreshTokenKey: o.secretKeys.refreshToken } : {}),
    ...(p.oauthEndpoints ? { endpoints: p.oauthEndpoints } : {}),
  });
  const factory = p.apiFactory ?? defaultCalendarApiFactory;

  const api = async (): Promise<CalendarApi> => factory(await auth.getClient());

  const readCtx = async (): Promise<ReadSyncContext> => ({
    api: await api(),
    blocks: p.blocks,
    links: p.links,
    clock: p.clock,
    logger: p.logger,
    timeZone: await p.getTimeZone(),
    ...cfg,
  });
  const publishCtx = async (): Promise<PublishContext> => ({
    api: await api(),
    blocks: p.blocks,
    links: p.links,
    clock: p.clock,
    logger: p.logger,
    timeZone: await p.getTimeZone(),
    appCalendarName: cfg.appCalendarName,
  });

  const readLinks = async () => (await p.links.list()).filter((l) => l.role === 'read');

  async function syncRead() {
    const ctx = await readCtx();
    const read: CalendarSyncResult[] = [];
    const readFailures: { calendarId: string; error: string }[] = [];
    for (const link of await readLinks()) {
      try {
        read.push(await syncCalendar(ctx, link));
      } catch (e) {
        const c = classifyError(e);
        if (c === 'auth' || c === 'config' || c === 'network') throw e; // global: drives the chip
        p.logger.warn('gcal: calendar sync failed', {
          calendarId: link.calendarId,
          class: c,
          error: errorMessage(e),
        });
        readFailures.push({ calendarId: link.calendarId, error: errorMessage(e) });
      }
    }
    if (readFailures.length && !read.length) {
      throw new Error(`Calendar sync failed: ${readFailures.map((f) => f.error).join('; ')}`);
    }
    return { read, readFailures };
  }

  async function publish(): Promise<PublishResult> {
    return publishBlocks(await publishCtx());
  }

  async function shouldPublish(): Promise<boolean> {
    // Do not create the "Founder OS" calendar until there is something to publish.
    if ((await p.links.list()).some((l) => l.role === 'publish')) return true;
    return (await p.blocks.listPublishableBlocks()).length > 0;
  }

  async function forceFullResync(): Promise<void> {
    for (const l of await p.links.list()) {
      if (l.syncToken) await p.links.upsert({ ...l, syncToken: null });
    }
  }

  async function syncAll(): Promise<SyncRunResult> {
    const r = await syncRead();
    const pub = (await shouldPublish()) ? await publish() : null;
    return { ...r, publish: pub };
  }

  const initialLastSyncedAt =
    (await p.links.list())
      .map((l) => l.lastSyncedAt)
      .filter((x): x is string => !!x)
      .sort()
      .pop() ?? null;

  const scheduler = createSyncScheduler({
    job: async () => {
      await syncAll();
    },
    clock: p.clock,
    logger: p.logger,
    isConnected: () => auth.isConnected(),
    initialLastSyncedAt,
    ...(p.scheduler ?? {}),
  });

  return {
    async connect(opts) {
      const r = await auth.connect(opts);
      await scheduler.refreshConnection();
      return r;
    },
    async disconnect() {
      const r = await auth.disconnect();
      // Sync tokens are tied to the old grant; force a full sync on the next connect.
      await forceFullResync();
      await scheduler.refreshConnection();
      return r;
    },
    isConnected: () => auth.isConnected(),
    async listCalendars() {
      const a = await api();
      const links = await p.links.list();
      const selected = new Set(links.filter((l) => l.role === 'read').map((l) => l.calendarId));
      const appCal = links.find((l) => l.role === 'publish')?.calendarId;
      const out: GoogleCalendarInfo[] = [];
      let pageToken: string | undefined;
      do {
        const { data } = await a.calendarList.list({ maxResults: 250, ...(pageToken ? { pageToken } : {}) });
        for (const c of data.items ?? []) {
          if (!c.id || c.deleted) continue;
          out.push({
            id: c.id,
            summary: c.summaryOverride ?? c.summary ?? c.id,
            description: c.description ?? null,
            primary: !!c.primary,
            accessRole: c.accessRole ?? null,
            backgroundColor: c.backgroundColor ?? null,
            timeZone: c.timeZone ?? null,
            selected: selected.has(c.id),
            isAppCalendar: c.id === appCal,
          });
        }
        pageToken = data.nextPageToken ?? undefined;
      } while (pageToken);
      return out.sort((x, y) => Number(y.primary) - Number(x.primary) || x.summary.localeCompare(y.summary));
    },
    async getSelectedCalendarIds() {
      return (await readLinks()).map((l) => l.calendarId);
    },
    async setSelectedCalendars(ids) {
      const appCal = (await p.links.list()).find((l) => l.role === 'publish')?.calendarId;
      const want = new Set(ids.filter((id) => id !== appCal));
      const current = await readLinks();
      for (const l of current) {
        if (!want.has(l.calendarId)) {
          await purgeCalendar(p.blocks, l.calendarId);
          await p.links.remove(l.calendarId);
        }
      }
      const have = new Set(current.map((l) => l.calendarId));
      for (const id of want) {
        if (have.has(id)) continue;
        const link: CalendarLink = {
          provider: 'google',
          calendarId: id,
          role: 'read',
          summary: null,
          syncToken: null,
          lastSyncedAt: null,
          windowStart: null,
          windowEnd: null,
        };
        await p.links.upsert(link);
      }
    },
    syncRead,
    publish,
    syncAll,
    forceFullResync,
    scheduler,
  };
}
