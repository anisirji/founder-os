/**
 * Sync scheduler + state for the Timeline chip (SPEC §10.3).
 *
 * Runs `job` every `intervalMs` (default 10 min) once started, and on `onFocus()` / `onOnline()` (debounced by
 * `minGapMs`). Runs are single-flight: overlapping triggers share the running promise. After an auth error the
 * automatic triggers pause until `syncNow()` is called explicitly (e.g. after Reconnect).
 */
import { classifyError, errorMessage } from './errors.js';
import type { Clock, Logger } from './types.js';

export type SyncStatus =
  | { kind: 'disconnected' }
  | { kind: 'never'; syncing: boolean }
  | { kind: 'ok'; lastSyncedAt: string; syncing: boolean }
  | { kind: 'offline'; lastSyncedAt: string | null; syncing: boolean }
  | { kind: 'auth_error'; lastSyncedAt: string | null; message: string; syncing: boolean }
  | { kind: 'error'; lastSyncedAt: string | null; message: string; syncing: boolean };

export interface SyncChip {
  label: string;
  tone: 'ok' | 'muted' | 'warn' | 'error';
  /** What clicking the chip should do. */
  action: 'reconnect' | 'retry' | 'connect' | null;
}

export function formatAgo(fromIso: string, now: Date): string {
  const mins = Math.max(0, Math.floor((now.getTime() - Date.parse(fromIso)) / 60_000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const h = Math.floor(mins / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

/** Chip text: `Synced 2m ago` / `Offline` / `Error — Reconnect` (+ a few states the spec leaves implicit). */
export function chipFor(status: SyncStatus, now: Date): SyncChip {
  switch (status.kind) {
    case 'disconnected':
      return { label: 'Not connected', tone: 'muted', action: 'connect' };
    case 'never':
      return { label: status.syncing ? 'Syncing…' : 'Not synced yet', tone: 'muted', action: null };
    case 'ok':
      return { label: `Synced ${formatAgo(status.lastSyncedAt, now)}`, tone: 'ok', action: null };
    case 'offline':
      return { label: 'Offline', tone: 'warn', action: 'retry' };
    case 'auth_error':
      return { label: 'Error — Reconnect', tone: 'error', action: 'reconnect' };
    case 'error':
      return { label: 'Error — Retry', tone: 'error', action: 'retry' };
  }
}

export interface TimerApi {
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface SchedulerOptions {
  job: () => Promise<void>;
  clock: Clock;
  logger: Logger;
  isConnected: () => Promise<boolean>;
  intervalMs?: number;
  /** Focus/online triggers are ignored if the previous attempt started less than this long ago. Default 60 s. */
  minGapMs?: number;
  /** Seed for the chip after app start (max calendar_links.last_synced_at). */
  initialLastSyncedAt?: string | null;
  timers?: TimerApi;
}

export interface SyncScheduler {
  start(): void;
  stop(): void;
  /** Call from BrowserWindow 'focus'. */
  onFocus(): Promise<void>;
  /** Call from powerMonitor 'resume' / an online event. */
  onOnline(): Promise<void>;
  /** Manual "Sync now" / after Reconnect. Ignores the gap and auth pause. */
  syncNow(): Promise<void>;
  getStatus(): SyncStatus;
  getChip(): SyncChip;
  subscribe(listener: (s: SyncStatus) => void): () => void;
  /** Re-evaluate connection state (after connect/disconnect). */
  refreshConnection(): Promise<void>;
  readonly running: boolean;
}

const defaultTimers: TimerApi = {
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h as NodeJS.Timeout),
};

export function createSyncScheduler(o: SchedulerOptions): SyncScheduler {
  const intervalMs = o.intervalMs ?? 10 * 60_000;
  const minGapMs = o.minGapMs ?? 60_000;
  const timers = o.timers ?? defaultTimers;
  let handle: unknown = null;
  let inflight: Promise<void> | null = null;
  let lastAttemptAt = 0;
  let lastSyncedAt: string | null = o.initialLastSyncedAt ?? null;
  let status: SyncStatus = lastSyncedAt
    ? { kind: 'ok', lastSyncedAt, syncing: false }
    : { kind: 'never', syncing: false };
  const listeners = new Set<(s: SyncStatus) => void>();

  const set = (s: SyncStatus) => {
    status = s;
    for (const l of listeners) {
      try {
        l(s);
      } catch (e) {
        o.logger.error('gcal: status listener threw', { error: errorMessage(e) });
      }
    }
  };
  const withSyncing = (syncing: boolean): SyncStatus =>
    status.kind === 'disconnected' ? status : ({ ...status, syncing } as SyncStatus);

  const run = (): Promise<void> => {
    if (inflight) return inflight;
    inflight = (async () => {
      lastAttemptAt = o.clock.now().getTime();
      if (!(await o.isConnected())) {
        set({ kind: 'disconnected' });
        return;
      }
      if (status.kind === 'disconnected') set({ kind: 'never', syncing: false });
      set(withSyncing(true));
      try {
        await o.job();
        lastSyncedAt = o.clock.now().toISOString();
        set({ kind: 'ok', lastSyncedAt, syncing: false });
      } catch (e) {
        const cls = classifyError(e);
        const message = errorMessage(e);
        o.logger.warn('gcal: sync failed', { class: cls, error: message });
        if (cls === 'auth' || cls === 'config')
          set({ kind: 'auth_error', lastSyncedAt, message, syncing: false });
        else if (cls === 'network') set({ kind: 'offline', lastSyncedAt, syncing: false });
        else set({ kind: 'error', lastSyncedAt, message, syncing: false });
      }
    })().finally(() => {
      inflight = null;
    });
    return inflight;
  };

  const auto = (): Promise<void> => {
    if (status.kind === 'auth_error') return Promise.resolve();
    if (inflight) return inflight;
    if (o.clock.now().getTime() - lastAttemptAt < minGapMs) return Promise.resolve();
    return run();
  };

  return {
    start() {
      if (handle !== null) return;
      handle = timers.setInterval(() => {
        void (status.kind === 'auth_error' ? Promise.resolve() : run());
      }, intervalMs);
      void auto();
    },
    stop() {
      if (handle === null) return;
      timers.clearInterval(handle);
      handle = null;
    },
    onFocus: auto,
    onOnline: auto,
    syncNow: run,
    getStatus: () => status,
    getChip: () => chipFor(status, o.clock.now()),
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    async refreshConnection() {
      if (!(await o.isConnected())) set({ kind: 'disconnected' });
      else if (status.kind === 'disconnected' || status.kind === 'auth_error') {
        set(lastSyncedAt ? { kind: 'ok', lastSyncedAt, syncing: false } : { kind: 'never', syncing: false });
      }
    },
    get running() {
      return handle !== null;
    },
  };
}
