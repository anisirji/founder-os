import { describe, expect, it, vi } from 'vitest';
import { chipFor, createSyncScheduler, formatAgo, type TimerApi } from '@core/calendar/scheduler.js';
import { FakeClock, httpError, silentLogger } from './fakes.js';

function manualTimers() {
  const fns: (() => void)[] = [];
  const timers: TimerApi = {
    setInterval: (fn) => {
      fns.push(fn);
      return fns.length - 1;
    },
    clearInterval: (h) => {
      fns[h as number] = () => {};
    },
  };
  return { timers, tick: () => fns.forEach((f) => f()), count: () => fns.length };
}

const setup = (job: () => Promise<void>, connected = true) => {
  const clock = new FakeClock(new Date('2026-12-14T06:00:00Z'));
  const t = manualTimers();
  const s = createSyncScheduler({
    job,
    clock,
    logger: silentLogger,
    isConnected: async () => connected,
    timers: t.timers,
    minGapMs: 60_000,
  });
  return { clock, s, ...t };
};

describe('chip', () => {
  it('formats the spec labels', () => {
    const now = new Date('2026-12-14T06:00:00Z');
    expect(chipFor({ kind: 'ok', lastSyncedAt: '2026-12-14T05:58:00Z', syncing: false }, now).label).toBe(
      'Synced 2m ago',
    );
    expect(chipFor({ kind: 'offline', lastSyncedAt: null, syncing: false }, now).label).toBe('Offline');
    expect(chipFor({ kind: 'auth_error', lastSyncedAt: null, message: 'x', syncing: false }, now)).toEqual({
      label: 'Error — Reconnect',
      tone: 'error',
      action: 'reconnect',
    });
    expect(formatAgo('2026-12-14T05:59:40Z', now)).toBe('just now');
    expect(formatAgo('2026-12-14T03:00:00Z', now)).toBe('3h ago');
  });
});

describe('scheduler', () => {
  it('runs on start, every interval tick, and on focus with a debounce', async () => {
    const job = vi.fn(async () => {});
    const { s, clock, tick } = setup(job);
    s.start();
    await vi.waitFor(() => expect(job).toHaveBeenCalledTimes(1));
    expect(s.getChip().label).toBe('Synced just now');

    await s.onFocus(); // within 60 s gap -> ignored
    expect(job).toHaveBeenCalledTimes(1);
    clock.advance(61_000);
    await s.onFocus();
    expect(job).toHaveBeenCalledTimes(2);

    clock.advance(5 * 60_000);
    expect(s.getChip().label).toBe('Synced 5m ago');
    tick();
    await vi.waitFor(() => expect(job).toHaveBeenCalledTimes(3));

    s.stop();
    expect(s.running).toBe(false);
  });

  it('is single-flight', async () => {
    let release!: () => void;
    const job = vi.fn(() => new Promise<void>((r) => (release = r)));
    const { s } = setup(job);
    const a = s.syncNow();
    const b = s.syncNow();
    await vi.waitFor(() => expect(job).toHaveBeenCalledTimes(1));
    expect(s.getStatus()).toMatchObject({ syncing: true });
    release();
    await Promise.all([a, b]);
    expect(job).toHaveBeenCalledTimes(1);
  });

  it('auth error -> "Error — Reconnect", pauses automatic runs until syncNow', async () => {
    const job = vi.fn(async (): Promise<void> => {
      throw httpError(400, {
        error: 'invalid_grant',
        error_description: 'Token has been expired or revoked.',
      });
    });
    const { s, clock, tick } = setup(job);
    await s.syncNow();
    expect(s.getChip()).toMatchObject({ label: 'Error — Reconnect', action: 'reconnect' });

    clock.advance(30 * 60_000);
    tick();
    await s.onFocus();
    expect(job).toHaveBeenCalledTimes(1);

    job.mockImplementation(async () => {});
    await s.syncNow(); // after Reconnect
    expect(s.getChip().label).toBe('Synced just now');
  });

  it('insufficient scopes also mean Reconnect', async () => {
    const { s } = setup(async () => {
      throw httpError(403, {
        error: {
          code: 403,
          status: 'PERMISSION_DENIED',
          details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }],
        },
      });
    });
    await s.syncNow();
    expect(s.getStatus().kind).toBe('auth_error');
  });

  it('network failure -> Offline and keeps the last sync time; retried on next trigger', async () => {
    let fail = false;
    const { s, clock } = setup(async () => {
      if (fail)
        throw Object.assign(new TypeError('fetch failed'), {
          cause: Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' }),
        });
    });
    await s.syncNow();
    fail = true;
    clock.advance(120_000);
    await s.onFocus();
    expect(s.getChip()).toMatchObject({ label: 'Offline', action: 'retry' });
    expect(s.getStatus()).toMatchObject({ lastSyncedAt: '2026-12-14T06:00:00.000Z' });
    fail = false;
    clock.advance(120_000);
    await s.onOnline();
    expect(s.getChip().label).toBe('Synced just now');
  });

  it('server errors show Error — Retry', async () => {
    const { s } = setup(async () => {
      throw httpError(503);
    });
    await s.syncNow();
    expect(s.getChip()).toMatchObject({ label: 'Error — Retry', action: 'retry' });
  });

  it('reports disconnected without running the job', async () => {
    const job = vi.fn(async () => {});
    const { s } = setup(job, false);
    await s.syncNow();
    expect(job).not.toHaveBeenCalled();
    expect(s.getChip()).toMatchObject({ label: 'Not connected', action: 'connect' });
  });

  it('notifies subscribers', async () => {
    const { s } = setup(async () => {});
    const seen: string[] = [];
    const off = s.subscribe((st) => seen.push(st.kind));
    await s.syncNow();
    off();
    expect(seen).toEqual(['never', 'ok']);
  });
});
