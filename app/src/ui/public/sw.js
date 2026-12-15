/* global self, caches */
/*
 * Founder OS web version service worker (DECISIONS §34). A plain script served from the app's own origin (CSP
 * `script-src 'self'`), registered by src/ui/web/sw-register.ts in the browser only, scope `/`.
 *
 * - hashed bundles (/assets/*): from the cache when there, else the network (then kept; they never change);
 * - icons, manifest, the offline page: from the cache, refreshed in the background;
 * - pages (/, /login): always from the Mac — they carry sign-in state or signed-in data and are never stored. When the
 *   Mac or the tunnel can't be reached, the offline page answers instead; it retries and reloads by itself;
 * - everything else is not touched: /api, /auth, /mcp, /oauth, /.well-known and /healthz go straight to the network.
 *   Nothing is stored that has Set-Cookie or Cache-Control no-store/private.
 * A new version waits until the app has been closed (no skipWaiting): code never changes under a running session.
 * Route rules are unit-tested in tests/unit/web/sw.test.ts.
 */
const SHELL = 'fos-shell-v1';
const OFFLINE = '/offline.html';
const PRECACHE = [OFFLINE, '/offline.js', '/pwa/icon-192.png', '/manifest.webmanifest'];
const MAX_ASSETS = 120;
/** what Cloudflare answers when the origin (the Mac) is down or the tunnel is gone */
const MAC_DOWN = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530]);
const PAGES = new Set(['/', '/login', '/index.html']);

/** 'asset' | 'static' | 'page' | null (null: not handled, the browser goes to the network as usual) */
function route(url, request) {
  if (request.method !== 'GET' || url.origin !== self.location.origin) return null;
  const p = url.pathname;
  if (/^\/(api|auth|mcp|oauth|\.well-known)(\/|$)/.test(p) || p === '/healthz' || p === '/sw.js') return null;
  if (request.mode === 'navigate') return PAGES.has(p) ? 'page' : null;
  if (p.startsWith('/assets/')) return 'asset';
  if (PRECACHE.includes(p) || p.startsWith('/pwa/')) return 'static';
  return null;
}

function storable(res) {
  if (!res || res.status !== 200 || res.type !== 'basic' || res.headers.has('set-cookie')) return false;
  return !/no-store|private/i.test(res.headers.get('cache-control') || '');
}

async function keep(cache, request, res) {
  if (!storable(res)) return;
  await cache.put(request, res);
  const keys = await cache.keys();
  const assets = keys.filter((k) => new URL(k.url).pathname.startsWith('/assets/'));
  for (const old of assets.slice(0, Math.max(0, assets.length - MAX_ASSETS))) await cache.delete(old);
}

async function fromCacheFirst(event) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(event.request, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(event.request);
  event.waitUntil(keep(cache, event.request, res.clone()));
  return res;
}

async function fromCacheRefreshed(event) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(event.request, { ignoreVary: true });
  const fresh = fetch(event.request).then(async (res) => {
    await keep(cache, event.request, res.clone());
    return res;
  });
  if (hit) {
    event.waitUntil(fresh.catch(() => {}));
    return hit;
  }
  return fresh;
}

async function offlinePage() {
  const cache = await caches.open(SHELL);
  return cache.match(OFFLINE);
}

async function page(event) {
  try {
    const res = await fetch(event.request);
    if (MAC_DOWN.has(res.status)) return (await offlinePage()) || res;
    return res;
  } catch (err) {
    const off = await offlinePage();
    if (off) return off;
    throw err;
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL).then((cache) =>
      Promise.all(
        PRECACHE.map((path) =>
          fetch(new Request(path, { cache: 'reload' }))
            .then((res) => keep(cache, path, res))
            .catch(() => {}),
        ),
      ),
    ),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith('fos-') && name !== SHELL) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const kind = route(new URL(event.request.url), event.request);
  if (kind === 'asset') event.respondWith(fromCacheFirst(event));
  else if (kind === 'static') event.respondWith(fromCacheRefreshed(event));
  else if (kind === 'page') event.respondWith(page(event));
});
