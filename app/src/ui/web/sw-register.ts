/**
 * Registers the service worker (src/ui/public/sw.js, scope `/`) in the web version only — install.ts and the sign-in
 * page call this; Electron never does. After the page has loaded, so it never competes with startup. Optional: the
 * app works the same without it (old browsers, private windows).
 */
export function registerServiceWorker(win: Window = window): void {
  const nav = win.navigator;
  if (!('serviceWorker' in nav) || !win.isSecureContext) return;
  const go = () => void nav.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  if (win.document.readyState === 'complete') go();
  else win.addEventListener('load', go, { once: true });
}
