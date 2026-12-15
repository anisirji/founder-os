import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { AniError } from '../../../src/ui/lib/ani';
import { AWAY_MS, NOT_SAVED, watchFailedSaves, watchLifecycle } from '../../../src/ui/web/lifecycle';
import { BACK_FOR_MS, SHOW_AFTER_MS, useWebUi } from '../../../src/ui/web/store';

/** Phone-app behaviour of the web version's live link: wake-ups, offline/online, the pill, failed saves. */
describe('web lifecycle', () => {
  let now = 0;
  let visibility: DocumentVisibilityState = 'visible';
  beforeEach(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  });
  const setup = () => {
    const bridge = { reconnectNow: vi.fn(), setOffline: vi.fn() };
    const stop = watchLifecycle(bridge, window, () => now);
    return { bridge, stop };
  };
  const show = (state: DocumentVisibilityState) => {
    visibility = state;
    document.dispatchEvent(new Event('visibilitychange'));
  };

  it('comes back to the foreground: retries at once; after a while away also refreshes the stream', () => {
    const { bridge, stop } = setup();
    show('hidden');
    now += 2000;
    show('visible');
    expect(bridge.reconnectNow).toHaveBeenLastCalledWith({ fresh: false });
    show('hidden');
    now += AWAY_MS;
    show('visible');
    expect(bridge.reconnectNow).toHaveBeenLastCalledWith({ fresh: true });
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    expect(bridge.reconnectNow).toHaveBeenCalledTimes(3);
    stop();
    show('visible');
    expect(bridge.reconnectNow).toHaveBeenCalledTimes(3);
  });

  it('device offline → stop trying; online → try now', () => {
    const { bridge, stop } = setup();
    window.dispatchEvent(new Event('offline'));
    expect(bridge.setOffline).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('online'));
    expect(bridge.reconnectNow).toHaveBeenCalledWith();
    stop();
  });

  it('says so when a change could not be saved because the Mac was unreachable (not for other errors)', async () => {
    const qc = new QueryClient();
    const shown: string[] = [];
    const stop = watchFailedSaves(qc, (t) => shown.push(t));
    const mutate = (code: string) =>
      qc
        .getMutationCache()
        .build(qc, {
          mutationFn: () => Promise.reject(new AniError({ code, message: 'x' })),
        })
        .execute(undefined)
        .catch(() => {});
    await mutate('validation_error');
    expect(shown).toEqual([]);
    await mutate('unavailable');
    expect(shown).toEqual([NOT_SAVED]);
    stop();
  });
});

describe('connection pill', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const pill = () => useWebUi.getState().pill;
  const set = (s: Parameters<ReturnType<typeof useWebUi.getState>['setConnection']>[0]) =>
    useWebUi.getState().setConnection(s);

  it('stays quiet for quick blips, shows a slow connect, offline at once, then "Back online" briefly', () => {
    set('online');
    set('reconnecting');
    vi.advanceTimersByTime(SHOW_AFTER_MS - 100);
    set('online');
    vi.advanceTimersByTime(SHOW_AFTER_MS);
    expect(pill()).toBe('hidden');

    set('reconnecting');
    vi.advanceTimersByTime(SHOW_AFTER_MS);
    expect(pill()).toBe('connecting');
    set('offline');
    expect(pill()).toBe('offline');
    set('online');
    expect(pill()).toBe('back');
    vi.advanceTimersByTime(BACK_FOR_MS);
    expect(pill()).toBe('hidden');
    // a later blip is quiet again
    set('reconnecting');
    set('online');
    expect(pill()).toBe('hidden');
  });
});
