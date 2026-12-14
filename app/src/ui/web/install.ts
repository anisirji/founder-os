/**
 * Web version entry (DECISIONS §34). Imported first by main.tsx: when there is no Electron preload (`window.ani`
 * is missing), install the HTTPS bridge and mark the page as web (`html[data-platform="web"]`, used by the
 * `web:` Tailwind variant). In the desktop app this module does nothing.
 */
import { createWebBridge } from '../lib/webBridge';
import { queryClient } from '../lib/query';
import { registerDesktopOnly } from './desktopOnly';
import { useWebUi } from './store';

declare global {
  interface Window {
    __aniWeb?: boolean;
  }
}

const w = (typeof window !== 'undefined' ? window : undefined) as (Window & { ani?: unknown }) | undefined;
if (w && !w.ani) {
  const bridge = createWebBridge({
    onSignedOut: () => window.location.assign('/login'),
    onResync: () => void queryClient.invalidateQueries(),
    onConnection: (s) => useWebUi.getState().setConnection(s),
  });
  registerDesktopOnly(bridge);
  w.ani = bridge;
  w.__aniWeb = true;
  document.documentElement.dataset.platform = 'web';
}
