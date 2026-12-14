import Database from 'better-sqlite3';
import { app } from 'electron';
import type { Actor } from '@shared/result';
import { getPlatform, setPlatform } from '@core/platform';
import type { Runtime } from '@core/runtime';
import { setClockSource } from '@core/scheduler/clock';
import { getScheduler, type PowerEvent } from '@core/scheduler/scheduler';

/**
 * E2E test hooks (worktree/qa/SELECTORS.md). Enabled ONLY with `ANI_TEST_HOOKS=1` on an unpackaged build;
 * a packaged app never installs them. Exposed in the main process as `globalThis.__aniTest`
 * (Playwright: `app.evaluate(() => globalThis.__aniTest.…)`).
 *
 * - `ANI_TEST_NOW=<UTC ISO>` freezes the app clock (bus `ctx.now`, scheduler, tray) at that instant.
 * - `clock.set(iso)` / `clock.advance(ms)` move it; advancing runs the 30 s scheduler ticks in between.
 * - `scheduler.tick()`, `power.emit('suspend'|'resume'|'lock-screen'|'unlock-screen')`
 * - `db.all(sql, params)` (separate read-only handle), `db.path()`
 * - `runAs(actor, command, input)`, `trayTitle()`, `notifications()`
 */
export function testHooksEnabled(): boolean {
  return process.env.ANI_TEST_HOOKS === '1' && !app.isPackaged;
}

let frozen: number | null = null;

/** Call before createRuntime so the bus and job runner use the injectable clock. */
export function installTestClock(): void {
  if (!testHooksEnabled()) return;
  const start = process.env.ANI_TEST_NOW ? Date.parse(process.env.ANI_TEST_NOW) : NaN;
  if (!Number.isNaN(start)) frozen = start;
  setClockSource(() => new Date(frozen ?? Date.now()));
}

const TICK_MS = 30_000;
const MAX_STEPS = 2880;

/** Call right after setPlatform (before services start) so launch-time notifications are recorded. */
export function attachTestHooks(rt: Runtime, dbPath: string): void {
  if (!testHooksEnabled()) return;
  const base = getPlatform();
  const notifications: { title: string; body: string }[] = [];
  let trayTitle = '';
  setPlatform({
    ...base,
    notify(o) {
      notifications.push({ title: o.title, body: o.body ?? '' });
      base.notify(o);
    },
    setTrayTitle(text) {
      trayTitle = text;
      base.setTrayTitle(text);
    },
  });
  let ro: Database.Database | null = null;
  const tick = async () => (await getScheduler()?.tick()) ?? null;

  const g = globalThis as { __aniTest?: Record<string, unknown> };
  g.__aniTest = {
    ...g.__aniTest, // keep hooks other modules registered (e.g. the AI mock's `ai.requests`)
    clock: {
      now: () => new Date(frozen ?? Date.now()).toISOString(),
      async set(iso: string) {
        frozen = Date.parse(iso);
        return tick();
      },
      async advance(ms: number) {
        const startAt = frozen ?? Date.now();
        const step = Math.max(TICK_MS, Math.ceil(ms / MAX_STEPS));
        for (let t = step; t < ms; t += step) {
          frozen = startAt + t;
          if (!getScheduler()?.suspended) await tick();
        }
        frozen = startAt + ms;
        return getScheduler()?.suspended ? null : tick();
      },
    },
    scheduler: { tick },
    power: { emit: (ev: PowerEvent) => getScheduler()?.power(ev) ?? null },
    db: {
      path: () => dbPath,
      all(sql: string, params: unknown[] = []) {
        ro ??= new Database(dbPath, { readonly: true, fileMustExist: true });
        return ro.prepare(sql).all(...params);
      },
    },
    runAs: (actor: Actor, command: string, input: unknown) => rt.bus.runRaw(command, input, { actor }),
    trayTitle: () => trayTitle,
    notifications: () => notifications.slice(),
  };
}
