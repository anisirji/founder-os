/**
 * Page-side start of the demo backend (loaded lazily by src/ui/demo/bridge.ts, so the ~2 MB core + SQLite wasm
 * never block the first paint): SQLite WebAssembly → restore today's snapshot or seed a fresh demo → keep the
 * snapshot in localStorage after every change.
 */
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { formatInTimeZone } from 'date-fns-tz';
import type { AniEventName } from '@shared/events';
import { clearStoredDemo, isResetting } from '../storage';
import { loadSnapshot, saveSnapshot } from './persist';
import { createDemoRuntime, visitorTimeZone, type DemoRuntime, type DemoRuntimeOptions } from './runtime';

export interface BootOptions {
  onEvent(event: AniEventName, payload: unknown): void;
  platform?: DemoRuntimeOptions['platform'];
}

function ensureProcessShim() {
  const g = globalThis as { process?: { env?: Record<string, string>; platform?: string } };
  g.process ??= { env: {}, platform: 'browser' };
  g.process.env ??= {};
}

export async function bootDemo(o: BootOptions): Promise<DemoRuntime> {
  ensureProcessShim();
  const sqlite3 = await sqlite3InitModule();
  const tz = visitorTimeZone();
  const day = formatInTimeZone(new Date(), tz, 'yyyy-MM-dd');
  const snapshot = loadSnapshot(day);
  let rt: DemoRuntime;
  try {
    rt = await createDemoRuntime({ sqlite3, snapshot, timeZone: tz, timers: true, platform: o.platform });
  } catch (e) {
    if (!snapshot) throw e;
    console.warn('[demo] stored demo could not be opened; starting fresh', e);
    clearStoredDemo();
    rt = await createDemoRuntime({ sqlite3, timeZone: tz, timers: true, platform: o.platform });
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  const save = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!isResetting()) saveSnapshot(rt.snapshot(), day, tz);
  };
  const later = () => {
    if (!timer) timer = setTimeout(save, 400);
  };
  rt.events.onAny((event, payload) => {
    if (event === 'db:changed' || event === 'jobs:updated') later();
    o.onEvent(event, payload);
  });
  if (!snapshot) save();
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') save();
  });
  return rt;
}
