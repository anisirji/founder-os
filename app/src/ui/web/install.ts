/**
 * Web version entry (DECISIONS §34). Imported first by main.tsx: when there is no Electron preload (`window.ani`
 * is missing), install the HTTPS bridge and mark the page as web (`html[data-platform="web"]`, used by the
 * `web:` Tailwind variant), keep the live link to the Mac up like a phone app does (./lifecycle.ts) and register
 * the service worker (./sw-register.ts). In the desktop app this module does nothing.
 */
import { createWebBridge, readBoot } from '../lib/webBridge';
import { queryClient } from '../lib/query';
import { registerDesktopOnly } from './desktopOnly';
import { watchFailedSaves, watchLifecycle } from './lifecycle';
import { useWebUi } from './store';
import { registerServiceWorker } from './sw-register';
import './web.css';

declare global {
  interface Window {
    __aniWeb?: boolean;
  }
}

const w = (typeof window !== 'undefined' ? window : undefined) as (Window & { ani?: unknown }) | undefined;
if (w && !w.ani) {
  const ui = useWebUi.getState();
  const bridge = createWebBridge({
    // the sign-in screen (a remembered browser asks for its password), back to the same page afterwards
    onSignedOut: () => window.location.replace(`/login${window.location.hash}`),
    onResync: () => void queryClient.invalidateQueries(),
    onConnection: (s) => useWebUi.getState().setConnection(s),
    boot: readBoot(window),
  });
  registerDesktopOnly(bridge);
  w.ani = bridge;
  w.__aniWeb = true;
  document.documentElement.dataset.platform = 'web';
  ui.setRetry(() => bridge.reconnectNow());
  watchLifecycle(bridge);
  watchFailedSaves(queryClient, (text) => useWebUi.getState().showNotice(text));
  registerServiceWorker();
}
