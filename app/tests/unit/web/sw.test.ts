import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

/**
 * The web version's service worker (src/ui/public/sw.js) run in a sandbox with fake caches and network: which
 * requests it answers, what it stores (only the app shell, never pages, API or auth), and the offline page.
 */
const CODE = readFileSync(resolve(__dirname, '../../../src/ui/public/sw.js'), 'utf8');
const ORIGIN = 'https://os.example.com';

/** same-origin response as a browser hands it to a service worker (clones keep the type, as in a browser) */
class BasicResponse extends Response {
  override get type(): ResponseType {
    return 'basic';
  }
  override clone(): Response {
    return Object.setPrototypeOf(super.clone(), BasicResponse.prototype) as Response;
  }
}
const basic = (body: string, init: ResponseInit = {}): Response => new BasicResponse(body, init);

interface FakeRequest {
  url: string;
  method: string;
  mode: string;
}

function load(network: (req: FakeRequest | Request) => Promise<Response>) {
  const handlers = new Map<string, (e: unknown) => void>();
  const stores = new Map<string, Map<string, Response>>();
  const key = (r: string | { url: string }) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).href;
  const cacheFor = (name: string) => {
    const m = stores.get(name) ?? new Map<string, Response>();
    stores.set(name, m);
    return {
      match: async (r: string | { url: string }) => m.get(key(r))?.clone(),
      put: async (r: string | { url: string }, res: Response) => void m.set(key(r), res),
      keys: async () => [...m.keys()].map((url) => ({ url })),
      delete: async (r: { url: string }) => m.delete(key(r)),
    };
  };
  const fetchSpy = vi.fn(network);
  class SwRequest extends Request {
    constructor(input: string, init?: RequestInit) {
      super(new URL(input, ORIGIN).href, init);
    }
  }
  const claim = vi.fn(async () => {});
  runInNewContext(CODE, {
    self: {
      location: new URL(`${ORIGIN}/`),
      registration: {},
      clients: { claim },
      addEventListener: (type: string, fn: (e: unknown) => void) => handlers.set(type, fn),
    },
    caches: {
      open: async (name: string) => cacheFor(name),
      keys: async () => [...stores.keys()],
      delete: async (name: string) => stores.delete(name),
    },
    fetch: fetchSpy,
    Request: SwRequest,
    URL,
    Promise,
    Set,
  });

  async function lifecycle(type: 'install' | 'activate') {
    const waits: Promise<unknown>[] = [];
    handlers.get(type)!({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
  }

  /** a fetch event → the response the worker gives, or null when it leaves the request alone */
  async function request(path: string, o: { method?: string; mode?: string } = {}) {
    const req: FakeRequest = {
      url: path.startsWith('http') ? path : `${ORIGIN}${path}`,
      method: o.method ?? 'GET',
      mode: o.mode ?? 'cors',
    };
    let answer: Promise<Response> | null = null;
    const waits: Promise<unknown>[] = [];
    handlers.get('fetch')!({
      request: req,
      respondWith: (p: Promise<Response>) => (answer = p),
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    });
    if (!answer) return null;
    const res = await (answer as Promise<Response>);
    await Promise.all(waits);
    return res;
  }

  const stored = (name = 'fos-shell-v1') =>
    [...(stores.get(name)?.keys() ?? [])].map((u) => u.slice(ORIGIN.length));
  return { lifecycle, request, stored, stores, fetch: fetchSpy, claim };
}

const offlineNetwork = (req: FakeRequest | Request) => {
  const path = new URL(req.url).pathname;
  return Promise.resolve(
    basic(path === '/offline.html' ? '<p>offline</p>' : `file ${path}`, {
      headers: { 'cache-control': 'public, max-age=86400' },
    }),
  );
};

describe('service worker', () => {
  it('precaches the offline page; activating drops old shell caches and takes over open pages', async () => {
    const sw = load(offlineNetwork);
    await sw.lifecycle('install');
    expect(sw.stored().sort()).toEqual([
      '/manifest.webmanifest',
      '/offline.html',
      '/offline.js',
      '/pwa/icon-192.png',
    ]);
    expect((sw.fetch.mock.calls[0]![0] as Request).cache).toBe('reload');
    sw.stores.set('fos-shell-v0', new Map());
    sw.stores.set('someone-else', new Map());
    await sw.lifecycle('activate');
    expect([...sw.stores.keys()].sort()).toEqual(['fos-shell-v1', 'someone-else']);
    expect(sw.claim).toHaveBeenCalled();
  });

  it('never touches the API, auth, MCP/OAuth, health, other origins, non-GET or unknown navigations', async () => {
    const sw = load(offlineNetwork);
    for (const path of [
      '/api/run',
      '/api/events',
      '/api/file?path=/x',
      '/api',
      '/auth/status',
      '/mcp',
      '/mcp/x',
      '/oauth/token',
      '/.well-known/oauth-authorization-server',
      '/healthz',
      '/sw.js',
      '/somewhere',
      'https://evil.example/assets/x.js',
    ])
      expect(await sw.request(path), path).toBeNull();
    expect(await sw.request('/assets/x.js', { method: 'POST' })).toBeNull();
    expect(await sw.request('/api/file?path=/x', { mode: 'navigate' })).toBeNull();
    expect(await sw.request('/settings', { mode: 'navigate' })).toBeNull();
    expect(sw.fetch).not.toHaveBeenCalled();
  });

  it('serves hashed bundles from the cache once fetched; stores only cacheable 200s without cookies', async () => {
    let next = (path: string) => basic(`js ${path}`, { headers: { 'cache-control': 'public, immutable' } });
    const sw = load(async (req) => next(new URL(req.url).pathname));
    expect(await (await sw.request('/assets/index-abc.js'))!.text()).toBe('js /assets/index-abc.js');
    expect(await (await sw.request('/assets/index-abc.js'))!.text()).toBe('js /assets/index-abc.js');
    expect(sw.fetch).toHaveBeenCalledTimes(1);
    expect(sw.stored()).toEqual(['/assets/index-abc.js']);

    for (const [path, res] of [
      ['/assets/a.js', () => basic('x', { headers: { 'cache-control': 'no-store' } })],
      ['/assets/b.js', () => basic('x', { headers: { 'cache-control': 'private, max-age=60' } })],
      ['/assets/c.js', () => basic('x', { headers: { 'set-cookie': 'a=b' } })],
      ['/assets/d.js', () => basic('x', { status: 404 })],
      ['/assets/e.js', () => new Response('opaque')],
    ] as const) {
      next = res;
      expect((await sw.request(path))!.status).toBe(res().status);
    }
    expect(sw.stored()).toEqual(['/assets/index-abc.js']);
  });

  it('icons and the manifest come from the cache and are refreshed in the background', async () => {
    let version = 1;
    const sw = load(async () => basic(`icon v${version}`, { headers: { 'cache-control': 'public' } }));
    expect(await (await sw.request('/pwa/icon-192.png'))!.text()).toBe('icon v1');
    version = 2;
    expect(await (await sw.request('/pwa/icon-192.png'))!.text()).toBe('icon v1');
    expect(await (await sw.request('/pwa/icon-192.png'))!.text()).toBe('icon v2');
  });

  it('pages always come from the Mac and are never stored; Mac or tunnel down → the offline page', async () => {
    let answer: () => Promise<Response> = async () =>
      basic('<title>app</title>', { headers: { 'cache-control': 'no-store' } });
    const sw = load((req) =>
      new URL(req.url).pathname === '/offline.html' ? offlineNetwork(req) : answer(),
    );
    await sw.lifecycle('install');
    expect(await (await sw.request('/', { mode: 'navigate' }))!.text()).toBe('<title>app</title>');
    expect(sw.stored()).not.toContain('/');
    for (const status of [502, 503, 504, 524, 530]) {
      answer = async () => basic('cloudflare error', { status });
      expect(await (await sw.request('/', { mode: 'navigate' }))!.text(), String(status)).toBe(
        '<p>offline</p>',
      );
    }
    answer = () => Promise.reject(new TypeError('Failed to fetch'));
    expect(await (await sw.request('/login', { mode: 'navigate' }))!.text()).toBe('<p>offline</p>');
    // other errors (signed out → 302, not found…) are the page's business
    answer = async () => basic('', { status: 403 });
    expect((await sw.request('/', { mode: 'navigate' }))!.status).toBe(403);
    expect(sw.stored()).not.toContain('/login');
  });
});
