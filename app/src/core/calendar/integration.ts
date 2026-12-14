/**
 * Google Calendar integration for the running app (SPEC §10): builds the module from settings + safeStorage,
 * runs the sync scheduler (every 10 min, on focus, on resume), and reports the chip state to the renderer
 * (`calendar:status`). Rebuilt when the client ID or the all-day setting changes.
 */
import type { CommandBus } from '../bus/bus';
import type { Db } from '../db/client';
import type { EventHub } from '../events';
import { getPlatform } from '../platform';
import { getPreference } from '../preferences/read';
import { blockRepository, linksRepository } from './appRepos';
import { calendarDepsFromApp, GOOGLE_SECRET_NAMES } from './appAdapter';
import { chipFor, type SyncStatus } from './scheduler';
import { createGoogleCalendar, type GoogleCalendar, type CreateGoogleCalendarParams } from './service';
import type { Logger } from './types';

export interface SyncState {
  state: 'synced' | 'offline' | 'error' | 'disconnected' | 'never' | 'not_configured';
  label: string;
  tone: 'ok' | 'muted' | 'warn' | 'error';
  action: 'reconnect' | 'retry' | 'connect' | null;
  syncing: boolean;
  last_synced_at: string | null;
  message: string | null;
  configured: boolean;
}

export interface CalendarIntegration {
  get(): Promise<GoogleCalendar | null>;
  state(): SyncState;
  reload(): Promise<void>;
  stop(): void;
}

let current: CalendarIntegration | null = null;
export const setCalendarIntegration = (c: CalendarIntegration | null) => void (current = c);
export const getCalendarIntegration = () => current;

export function stateFor(status: SyncStatus | null, configured: boolean, now: Date): SyncState {
  if (!configured)
    return {
      state: 'not_configured',
      label: 'Calendar off',
      tone: 'muted',
      action: 'connect',
      syncing: false,
      last_synced_at: null,
      message: null,
      configured,
    };
  const s = status ?? { kind: 'disconnected' as const };
  const chip = chipFor(s, now);
  const map: Record<SyncStatus['kind'], SyncState['state']> = {
    ok: 'synced',
    offline: 'offline',
    auth_error: 'error',
    error: 'error',
    disconnected: 'disconnected',
    never: 'never',
  };
  return {
    state: map[s.kind],
    label: chip.label,
    tone: chip.tone,
    action: chip.action,
    syncing: 'syncing' in s ? s.syncing : false,
    last_synced_at: 'lastSyncedAt' in s ? s.lastSyncedAt : null,
    message: 'message' in s ? s.message : null,
    configured,
  };
}

export function createCalendarIntegration(o: {
  db: Db;
  bus: CommandBus;
  events?: EventHub;
  openExternal: (url: string) => void | Promise<void>;
  logger?: Logger;
  now?: () => Date;
  /** test seam */
  extra?: Partial<CreateGoogleCalendarParams>;
}): CalendarIntegration {
  const now = o.now ?? (() => new Date());
  const logger: Logger = o.logger ?? { debug() {}, info() {}, warn() {}, error() {} };
  let gcal: GoogleCalendar | null = null;
  let building: Promise<GoogleCalendar | null> | null = null;
  let unsubscribe: (() => void) | null = null;
  let key = '';

  const configured = () =>
    !!getPreference(o.db, 'google.client_id') && getPlatform().secrets.has(GOOGLE_SECRET_NAMES.clientSecret);
  const settingsKey = () =>
    `${getPreference(o.db, 'google.client_id')}|${getPreference(o.db, 'google.all_day')}`;

  const emit = () =>
    o.events?.emit('calendar:status', stateFor(gcal?.scheduler.getStatus() ?? null, configured(), now()));

  function teardown() {
    unsubscribe?.();
    unsubscribe = null;
    gcal?.scheduler.stop();
    gcal = null;
  }

  async function build(): Promise<GoogleCalendar | null> {
    if (!configured()) return null;
    const deps = calendarDepsFromApp({
      db: o.db,
      getClientId: () => getPreference(o.db, 'google.client_id'),
      now,
    });
    const g = await createGoogleCalendar({
      ...deps,
      options: { ...deps.options, allDay: getPreference(o.db, 'google.all_day') },
      openExternal: o.openExternal,
      blocks: blockRepository(o.db, o.bus),
      links: linksRepository(o.db, o.bus),
      logger,
      ...o.extra,
    });
    unsubscribe = g.scheduler.subscribe(() => emit());
    g.scheduler.start();
    await g.scheduler.refreshConnection();
    return g;
  }

  async function get(): Promise<GoogleCalendar | null> {
    const k = settingsKey();
    if (gcal && k === key) return gcal;
    if (building) return building;
    building = (async () => {
      const allDayChanged = gcal !== null && key.split('|')[1] !== k.split('|')[1];
      teardown();
      key = k;
      gcal = await build();
      if (gcal && allDayChanged) await gcal.forceFullResync();
      emit();
      return gcal;
    })().finally(() => (building = null));
    return building;
  }

  return {
    get,
    state: () => stateFor(gcal?.scheduler.getStatus() ?? null, configured(), now()),
    async reload() {
      if (!configured()) {
        teardown();
        key = '';
        emit();
        return;
      }
      await get();
    },
    stop: teardown,
  };
}

declare module '@shared/events' {
  interface AniEvents {
    /** Google Calendar sync chip changed */
    'calendar:status': SyncState;
  }
}
