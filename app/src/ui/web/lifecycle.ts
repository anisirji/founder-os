import type { QueryClient } from '@tanstack/react-query';
import type { LiveWebBridge } from '../lib/webBridge';

/**
 * Phone-app behaviour of the live link (DECISIONS §34): reconnect at once when the device comes back online or the
 * app returns to the foreground — after a while away the stream is replaced and everything refreshed, since a
 * suspended page misses events — and stop trying while the device is offline.
 */
export const AWAY_MS = 10_000;

export function watchLifecycle(
  bridge: Pick<LiveWebBridge, 'reconnectNow' | 'setOffline'>,
  win: Window = window,
  now: () => number = Date.now,
): () => void {
  const doc = win.document;
  let hiddenAt = 0;
  const onOnline = () => bridge.reconnectNow();
  const onOffline = () => bridge.setOffline();
  const onVisibility = () => {
    if (doc.visibilityState === 'hidden') {
      hiddenAt = now();
      return;
    }
    const away = hiddenAt ? now() - hiddenAt : 0;
    hiddenAt = 0;
    bridge.reconnectNow({ fresh: away >= AWAY_MS });
  };
  // back from the back/forward cache: the page was frozen with a dead stream
  const onPageShow = (e: PageTransitionEvent) => {
    if (e.persisted) bridge.reconnectNow({ fresh: true });
  };
  win.addEventListener('online', onOnline);
  win.addEventListener('offline', onOffline);
  win.addEventListener('pageshow', onPageShow);
  doc.addEventListener('visibilitychange', onVisibility);
  return () => {
    win.removeEventListener('online', onOnline);
    win.removeEventListener('offline', onOffline);
    win.removeEventListener('pageshow', onPageShow);
    doc.removeEventListener('visibilitychange', onVisibility);
  };
}

export const NOT_SAVED = 'Not saved: your Mac can’t be reached. Try again once it’s back.';

/** A change that failed because the Mac was unreachable is said out loud (reads simply keep their last data). */
export function watchFailedSaves(qc: QueryClient, show: (text: string) => void): () => void {
  return qc.getMutationCache().subscribe((e) => {
    if (e.type !== 'updated' || e.action.type !== 'error') return;
    if ((e.action.error as { code?: string } | null)?.code === 'unavailable') show(NOT_SAVED);
  });
}
