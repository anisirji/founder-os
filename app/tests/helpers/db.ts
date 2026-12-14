import type { AniEventName } from '@shared/events';
import { createBus, type CommandBus } from '@core/bus/bus';
import { discoverCommands } from '@core/bus/registry';
import type { AnyCommand } from '@core/bus/types';
import { openDatabase, type Db, type SqliteHandle } from '@core/db/client';
import { seedDefaults } from '@core/db/seed';
import { createEventHub, type EventHub } from '@core/events';
import { memoryPlatform, setPlatform } from '@core/platform';

export interface TestEnv {
  db: Db;
  sqlite: SqliteHandle;
  bus: CommandBus;
  events: EventHub;
  /** every event emitted through the hub, in order */
  emitted: { event: AniEventName; payload: unknown }[];
  platform: ReturnType<typeof memoryPlatform>;
  /** mutable clock used by the bus */
  clock: { now: Date };
  close(): void;
}

/**
 * Fresh in-memory SQLite with all migrations applied, a bus with every discovered command
 * (+ `extraCommands`), an in-memory platform fake and a controllable clock.
 */
export function createTestEnv(
  opts: { seed?: boolean; extraCommands?: AnyCommand[]; now?: Date } = {},
): TestEnv {
  const { db, sqlite } = openDatabase(':memory:');
  if (opts.seed ?? true) seedDefaults(db);
  const events = createEventHub();
  const emitted: TestEnv['emitted'] = [];
  events.onAny((event, payload) => emitted.push({ event, payload }));
  const platform = memoryPlatform();
  setPlatform(platform);
  const clock = { now: opts.now ?? new Date('2026-12-14T09:00:00.000Z') };
  const bus = createBus({
    db,
    events,
    clock: () => clock.now,
    commands: [...discoverCommands(), ...(opts.extraCommands ?? [])],
    log: () => {},
  });
  return { db, sqlite, bus, events, emitted, platform, clock, close: () => sqlite.close() };
}

/** Unwraps an ok result or fails the test with the error. */
export function expectOk<T>(
  res: { ok: true; data: T } | { ok: false; error: { code: string; message: string } },
): T {
  if (!res.ok) throw new Error(`Expected ok, got ${res.error.code}: ${res.error.message}`);
  return res.data;
}
