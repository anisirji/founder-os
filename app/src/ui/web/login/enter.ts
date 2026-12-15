import type { Root } from 'react-dom/client';

/**
 * Starting the app from the sign-in page (DECISIONS §34). Every request through the tunnel is a long round trip to the
 * Mac, so the sign-in page lists the app's bundles (`link[data-fos-app]`, added by src/core/web/pages.ts), prefetches
 * them once its own page has loaded and, once signed in, starts the app right here instead of loading `/` again:
 * React and the shared chunks are already running, the bundles are usually in the browser cache, and the sign-in
 * response's `boot` results go to the web bridge (lib/webBridge.ts readBoot). Anything missing or failing → a normal
 * load of `/`.
 */
const appLinks = () => [...document.querySelectorAll<HTMLLinkElement>('link[data-fos-app]')];

function addLink(rel: string, href: string): HTMLLinkElement {
  const l = document.createElement('link');
  l.rel = rel;
  l.href = href;
  l.crossOrigin = ''; // same request mode as the module scripts and stylesheets of index.html
  document.head.appendChild(l);
  return l;
}

const stylesheet = (href: string) =>
  new Promise<void>((resolve, reject) => {
    const l = addLink('stylesheet', href);
    l.onload = () => resolve();
    l.onerror = () => reject(new Error(`Could not load ${href}`));
  });

export async function enterApp(root: Root, boot: unknown): Promise<void> {
  const links = appLinks();
  const entry = links.find((l) => l.dataset.fosApp === 'entry');
  if (!entry) return window.location.replace('/');
  try {
    // fetch every app module at once (not entry first, then its imports), styles before the first app frame
    for (const l of links) if (l.dataset.fosApp !== 'style') addLink('modulepreload', l.href);
    await Promise.all(links.filter((l) => l.dataset.fosApp === 'style').map((l) => stylesheet(l.href)));
    window.__fosBoot = boot;
    root.unmount();
    history.replaceState(null, '', `/${window.location.hash}`);
    document.title = 'Founder OS';
    await import(/* @vite-ignore */ entry.href);
  } catch (e) {
    console.warn('[ani] starting the app in place failed; loading it', e);
    window.location.replace('/');
  }
}

/**
 * Puts the app's bundles in the browser cache while the user signs in: after the sign-in page's own load, so they
 * never compete with it. `rel=prefetch` where supported, else (Safari) low-priority fetches.
 */
export function warmAppCache(): void {
  const prefetch = document.createElement('link').relList?.supports?.('prefetch');
  const warm = () => {
    for (const l of appLinks()) {
      if (!prefetch) {
        void fetch(l.href, { credentials: 'same-origin', priority: 'low' } as RequestInit).catch(() => {});
        continue;
      }
      const p = addLink('prefetch', l.href);
      p.as = l.dataset.fosApp === 'style' ? 'style' : 'script';
    }
  };
  if (document.readyState === 'complete') warm();
  else window.addEventListener('load', warm, { once: true });
}
