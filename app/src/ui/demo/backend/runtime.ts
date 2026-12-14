/**
 * The browser demo's "main process": the real core (migrations, command bus, undo, jobs, chat routing, AI tool
 * executor, scheduler) over an in-memory SQLite (WebAssembly). Only the AI provider is scripted (ai.ts) and the
 * platform is a browser stand-in (no tray, no Keychain, no files).
 *
 * This module runs in the page (src/ui/demo/install.ts loads it lazily) and in Vitest (tests/unit/demo).
 */
import type { Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import type { AniEventName } from '@shared/events';
import type { CommandResult } from '@shared/result';
import { createBus, type CommandBus } from '@core/bus/bus';
import type { RunOptions } from '@core/bus/types';
import type { Db } from '@core/db/client';
import { runMigrations } from '@core/db/migrate';
import * as schema from '@core/db/schema';
import { seedDefaults } from '@core/db/seed';
import { createEventHub, type EventHub } from '@core/events';
import { createJobRunner, type JobRunner } from '@core/jobs/runner';
import { initAi, resetAi } from '@core/ai/runtime';
import { setChatRuntime } from '@core/chat/bus';
import { memoryPlatform, setPlatform, type Platform } from '@core/platform';
import { createScheduler } from '@core/scheduler/scheduler';
import { setClockSource } from '@core/scheduler/clock';
import { syncSearchIndex } from '@core/reports/searchIndex';
import { getPreference } from '@core/preferences/read';
import { createDemoProvider, setDemoTimeZone } from './ai';
import { seedDemo } from './fixtures';
import { openWasmDatabase, type SqliteFacade } from './sqlite';

export interface DemoRuntime {
  db: Db;
  sqlite: SqliteFacade;
  bus: CommandBus;
  events: EventHub;
  jobs: JobRunner;
  /** Run a command as the visitor (actor `user`). */
  run(name: string, input?: unknown, opts?: RunOptions): Promise<CommandResult<unknown>>;
  /** SQLite file bytes for the localStorage snapshot. */
  snapshot(): Uint8Array;
  /** One scheduler pass (check-ins due, reminders). Also runs on a 30 s timer when `timers` is on. */
  tick(): Promise<void>;
  close(): Promise<void>;
}

export interface DemoRuntimeOptions {
  sqlite3: Sqlite3Static;
  /** Restore this snapshot instead of seeding a fresh demo. */
  snapshot?: Uint8Array | null;
  clock?: () => Date;
  /** IANA zone for `work.timezone` on a fresh seed (default: the visitor's zone). */
  timeZone?: string;
  /** Start the job runner, scheduler and search-index timers (the page: yes; unit tests: no). */
  timers?: boolean;
  /** Browser stand-ins for notifications and the quick check-in window. */
  platform?: Partial<Pick<Platform, 'notify' | 'openQuickCheckin' | 'closeQuickCheckin' | 'showMainWindow'>>;
}

export function visitorTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export async function createDemoRuntime(o: DemoRuntimeOptions): Promise<DemoRuntime> {
  const clock = o.clock ?? (() => new Date());
  setClockSource(clock);
  const sqlite = openWasmDatabase(o.sqlite3, o.snapshot);
  runMigrations(sqlite as never);
  const db = drizzle(sqlite as never, { schema }) as unknown as Db;

  const platform = { ...memoryPlatform(), ...o.platform };
  platform.paths = { userData: '/demo', attachments: '/demo/attachments', backups: '/demo/backups' };
  setPlatform(platform);

  const events = createEventHub();
  const bus = createBus({ db, events, clock, log: (m, e) => console.warn(`[demo] ${m}`, e ?? '') });

  initAi({
    db,
    bus,
    now: clock,
    fakeKeys: true,
    deps: { createProvider: () => createDemoProvider(bus, clock) },
  });
  setChatRuntime({ bus, db });

  if (!o.snapshot) await seedDemo({ db, bus, now: clock(), timeZone: o.timeZone ?? visitorTimeZone() });
  else seedDefaults(db, clock()); // preferences added by a newer build
  setDemoTimeZone(bus, getPreference(db, 'work.timezone') || visitorTimeZone());
  // Optional one-line feedback after a check-in (as ai.service.ts does in the desktop app).
  const on = events.on as unknown as (e: string, cb: (p: unknown) => void) => () => void;
  const offFeedback = on('checkin:answered', (p) => {
    const checkinId = (p as { checkinId?: unknown } | null)?.checkinId;
    if (typeof checkinId === 'string')
      void bus.runRaw('checkin_feedback', { checkinId }, { actor: 'system' }).catch(() => {});
  });

  const jobs = createJobRunner({ db, bus, events, clock, pollMs: 1000 });
  const scheduler = createScheduler({ db, bus, now: clock, idleSeconds: () => 0 });
  const stops: Array<() => void> = [offFeedback];
  const indexNow = () => {
    try {
      syncSearchIndex(db);
    } catch (e) {
      console.warn('[demo] search index', e);
    }
  };
  indexNow();
  if (o.timers) {
    jobs.start();
    const t = setInterval(() => void scheduler.tick(), 30_000);
    const first = setTimeout(() => void scheduler.launch(), 1500);
    let pending: ReturnType<typeof setTimeout> | null = null;
    const offIndex = events.on('db:changed', () => {
      pending ??= setTimeout(() => {
        pending = null;
        indexNow();
      }, 500);
    });
    stops.push(
      () => clearInterval(t),
      () => clearTimeout(first),
      offIndex,
    );
  }

  return {
    db,
    sqlite,
    bus,
    events,
    jobs,
    run: (name, input, opts) => bus.runRaw(name, input ?? {}, { actor: 'user', ...opts }),
    snapshot: () => sqlite.export(),
    async tick() {
      await scheduler.tick();
    },
    async close() {
      stops.forEach((s) => s());
      await jobs.stop();
      setChatRuntime(null);
      resetAi();
      sqlite.close();
    },
  };
}

/** Every event the hub emits, for the bridge (the desktop app forwards these over IPC). */
export function forwardEvents(
  rt: DemoRuntime,
  cb: (event: AniEventName, payload: unknown) => void,
): () => void {
  return rt.events.onAny(cb);
}
