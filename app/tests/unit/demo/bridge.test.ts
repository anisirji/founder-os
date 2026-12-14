import { createHash as nodeHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDemoBridge, DEMO_REFUSED } from '@ui/demo/bridge';
import { encodeSnapshot, fromBase64, loadSnapshot, saveSnapshot, toBase64 } from '@ui/demo/backend/persist';
import { DEMO_STORAGE_KEY, isResetting, readStoredDemo, resetDemo } from '@ui/demo/storage';
import { createHash } from '@ui/demo/shims/crypto';
import * as path from '@ui/demo/shims/path';
import { EventEmitter } from '@ui/demo/shims/events';

/** A Map-backed localStorage for Node. */
function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
}

describe('demo bridge (window.ani in the browser demo)', () => {
  it('queues calls until the backend is ready, then answers them', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const bridge = createDemoBridge(async () => {
      await gate;
      return { run: async (name) => ({ ok: true, data: { name }, changes: [] }) };
    });
    const pending = bridge.run('list_tasks', {});
    release();
    await expect(pending).resolves.toMatchObject({ ok: true, data: { name: 'list_tasks' } });
  });

  it('refuses desktop-only / secret commands with a friendly message', async () => {
    const bridge = createDemoBridge(async () => ({
      run: async () => ({ ok: true, data: null, changes: [] }),
    }));
    expect(DEMO_REFUSED.has('set_secret')).toBe(true);
    const res = await bridge.run('set_secret', { name: 'anthropic.api_key', value: 'x' });
    expect(res).toMatchObject({ ok: false, error: { code: 'unavailable' } });
  });

  it('delivers backend events to listeners and supports intercepts', async () => {
    let dispatch!: (e: string, p: unknown) => void;
    const bridge = createDemoBridge(async (d) => {
      dispatch = d;
      return { run: async () => ({ ok: true, data: null, changes: [] }) };
    });
    await bridge.ready;
    const got: unknown[] = [];
    const off = bridge.on('db:changed', (p) => got.push(p));
    dispatch('db:changed', { command: 'create_task' });
    off();
    dispatch('db:changed', { command: 'ignored' });
    expect(got).toEqual([{ command: 'create_task' }]);
    bridge.intercept('open_quick_capture', () => ({ ok: true, data: { opened: true }, changes: [] }));
    await expect(bridge.run('open_quick_capture', {})).resolves.toMatchObject({ data: { opened: true } });
  });

  it('reports a backend that failed to start', async () => {
    const bridge = createDemoBridge(async () => {
      throw new Error('no wasm');
    });
    await bridge.ready;
    await expect(bridge.run('list_tasks', {})).resolves.toMatchObject({
      ok: false,
      error: { code: 'unavailable' },
    });
  });
});

describe('demo persistence (localStorage)', () => {
  const g = globalThis as { localStorage?: unknown };
  let saved: unknown;
  beforeEach(() => {
    saved = g.localStorage;
    g.localStorage = memoryStorage();
  });
  afterEach(() => {
    g.localStorage = saved;
  });

  it('round-trips the database bytes (gzip + base64)', () => {
    const bytes = new Uint8Array(5000).map((_, i) => (i * 7) % 256);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
    expect(saveSnapshot(bytes, '2026-12-16', 'Europe/Berlin')).toBe(true);
    expect(readStoredDemo()?.day).toBe('2026-12-16');
    expect(loadSnapshot('2026-12-16')).toEqual(bytes);
  });

  it('drops a demo saved on an earlier day (its "today" would be stale)', () => {
    saveSnapshot(new Uint8Array([1, 2, 3]), '2026-12-15', 'Europe/Berlin');
    expect(loadSnapshot('2026-12-16')).toBeNull();
  });

  it('reset clears the stored demo and blocks later saves until reload', () => {
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(encodeSnapshot(new Uint8Array([1]), 'd', 'UTC')));
    let reloaded = false;
    resetDemo(() => (reloaded = true));
    expect(reloaded).toBe(true);
    expect(localStorage.getItem(DEMO_STORAGE_KEY)).toBeNull();
    expect(isResetting()).toBe(true);
    expect(saveSnapshot(new Uint8Array([9]), 'd', 'UTC')).toBe(false);
  });
});

describe('browser shims for Node modules (demo build only)', () => {
  it('sha256 matches node:crypto', () => {
    for (const s of ['', 'abc', 'x'.repeat(1000), 'héllo wörld'])
      expect(createHash('sha256').update(s).digest('hex')).toBe(nodeHash('sha256').update(s).digest('hex'));
  });

  it('path helpers behave like POSIX node:path', () => {
    expect(path.join('/demo', 'attachments', '../x.png')).toBe('/demo/x.png');
    expect(path.basename('/a/b/c.txt', '.txt')).toBe('c');
    expect(path.extname('/a/b/c.tar.gz')).toBe('.gz');
    expect(path.dirname('/a/b/c')).toBe('/a/b');
    expect(path.relative('/a/b', '/a/c/d')).toBe('../c/d');
  });

  it('EventEmitter: on / once / off / emit', () => {
    const ee = new EventEmitter();
    const got: unknown[] = [];
    const fn = (v: unknown) => got.push(v);
    ee.on('x', fn);
    ee.once('x', (v) => got.push(`once:${String(v)}`));
    ee.emit('x', 1);
    ee.emit('x', 2);
    ee.off('x', fn);
    ee.emit('x', 3);
    expect(got).toEqual([1, 'once:1', 2]);
  });
});
