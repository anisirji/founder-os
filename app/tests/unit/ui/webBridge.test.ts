import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWebBridge, isWeb } from '../../../src/ui/lib/webBridge';
import { collectSections } from '../../../src/ui/lib/collect';
import { registerDesktopOnly } from '../../../src/ui/web/desktopOnly';
import { useWebUi } from '../../../src/ui/web/store';

type FetchCall = { url: string; init?: RequestInit };

function fakeFetch(responder: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: FetchCall[] = [];
  const fn = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), ...(init ? { init } : {}) });
    return responder(String(url), init);
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

class FakeES {
  static instances: FakeES[] = [];
  readyState = 0;
  onmessage: ((m: MessageEvent<string>) => void) | null = null;
  onerror: (() => void) | null = null;
  private handlers = new Map<string, Array<() => void>>();
  constructor(readonly url: string) {
    FakeES.instances.push(this);
  }
  addEventListener(name: string, cb: () => void) {
    this.handlers.set(name, [...(this.handlers.get(name) ?? []), cb]);
  }
  fire(name: string) {
    this.handlers.get(name)?.forEach((cb) => cb());
  }
  close() {
    this.readyState = 2;
  }
}

afterEach(() => {
  FakeES.instances = [];
  delete (globalThis as { __aniWeb?: boolean }).__aniWeb;
});

describe('web bridge: run', () => {
  it('posts to /api/run with the CSRF header and binary values on the wire, and decodes binary results', async () => {
    const f = fakeFetch(() => json({ ok: true, data: { file: { $bytes: 'AQID' } }, changes: [] }));
    const b = createWebBridge({ fetch: f.fn });
    const res = await b.run('chat_attach', { data: new Uint8Array([1, 2, 3]), originalName: 'a.txt' });
    expect(f.calls[0]!.url).toBe('/api/run');
    const init = f.calls[0]!.init!;
    expect((init.headers as Record<string, string>)['x-founder-os']).toBe('1');
    expect(JSON.parse(init.body as string)).toEqual({
      name: 'chat_attach',
      input: { data: { $bytes: 'AQID' }, originalName: 'a.txt' },
    });
    expect(res.ok && (res.data as { file: Uint8Array }).file).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('signs out on 401 and reports an unreachable Mac on non-JSON / network errors', async () => {
    const signedOut = vi.fn();
    const b401 = createWebBridge({
      fetch: fakeFetch(() => json({ error: 'signed_out' }, 401)).fn,
      onSignedOut: signedOut,
    });
    expect(await b401.run('ping', {})).toMatchObject({ ok: false, error: { code: 'unauthorized' } });
    await b401.run('ping', {});
    expect(signedOut).toHaveBeenCalledTimes(1);

    const html = createWebBridge({
      fetch: fakeFetch(
        () =>
          new Response('<html>Bad gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } }),
      ).fn,
    });
    expect(await html.run('ping', {})).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    const down = createWebBridge({
      fetch: (async () => {
        throw new TypeError('Failed to fetch');
      }) as unknown as typeof fetch,
    });
    expect(await down.run('ping', {})).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    const forbidden = createWebBridge({
      fetch: fakeFetch(() => json({ error: 'Cloudflare Access sign-in required' }, 403)).fn,
    });
    expect(await forbidden.run('ping', {})).toMatchObject({
      ok: false,
      error: { message: 'Cloudflare Access sign-in required' },
    });
  });

  it('answers intercepted (desktop-only) commands in the page', async () => {
    const f = fakeFetch(() => json({ ok: true, data: {}, changes: [] }));
    const b = createWebBridge({ fetch: f.fn });
    b.intercept('open_quick_checkin', () => ({ ok: true, data: { opened: true }, changes: [] }));
    expect(await b.run('open_quick_checkin', {})).toMatchObject({ ok: true });
    expect(f.calls).toHaveLength(0);
  });
});

describe('web bridge: live events', () => {
  it('opens one EventSource, dispatches events, and refreshes everything after a reconnect', async () => {
    const resync = vi.fn();
    const states: string[] = [];
    const b = createWebBridge({
      fetch: fakeFetch(() => json({ signedIn: true })).fn,
      EventSource: FakeES as unknown as typeof EventSource,
      onResync: resync,
      onConnection: (s) => states.push(s),
    });
    const got: unknown[] = [];
    b.on('db:changed', (p) => got.push(p));
    b.on('jobs:updated', () => {});
    expect(FakeES.instances).toHaveLength(1);
    const es = FakeES.instances[0]!;
    expect(es.url).toBe('/api/events');
    es.fire('ready');
    es.onmessage!({
      data: JSON.stringify({ name: 'db:changed', payload: { entities: ['tasks'] } }),
    } as MessageEvent<string>);
    expect(got).toEqual([{ entities: ['tasks'] }]);
    expect(resync).not.toHaveBeenCalled();
    // network blip: the browser reconnects by itself; 'ready' again → resync
    es.onerror!();
    es.fire('ready');
    expect(resync).toHaveBeenCalledTimes(1);
    expect(states).toEqual(['connecting', 'online', 'reconnecting', 'online']);
  });

  it('after the stream is closed: signed out → sign-in page, still signed in → reconnect with backoff', async () => {
    const signedOut = vi.fn();
    const timers: Array<[() => void, number]> = [];
    let signedIn = false;
    const b = createWebBridge({
      fetch: fakeFetch(() => json({ signedIn })).fn,
      EventSource: FakeES as unknown as typeof EventSource,
      onSignedOut: signedOut,
      setTimeout: (fn, ms) => timers.push([fn, ms]),
    });
    b.on('db:changed', () => {});
    const es = FakeES.instances[0]!;
    es.readyState = 2;
    es.onerror!();
    await vi.waitFor(() => expect(signedOut).toHaveBeenCalled());

    signedIn = true;
    const b2 = createWebBridge({
      fetch: fakeFetch(() => json({ signedIn })).fn,
      EventSource: FakeES as unknown as typeof EventSource,
      setTimeout: (fn, ms) => timers.push([fn, ms]),
    });
    b2.on('db:changed', () => {});
    const es2 = FakeES.instances[1]!;
    es2.readyState = 2;
    es2.onerror!();
    await vi.waitFor(() => expect(timers).toHaveLength(1));
    expect(timers[0]![1]).toBe(1000);
    timers[0]![0]();
    expect(FakeES.instances).toHaveLength(3);
  });

  it('emitLocal delivers page-made events (browser voice → chat:voice)', () => {
    const b = createWebBridge({
      fetch: fakeFetch(() => json({})).fn,
      EventSource: FakeES as unknown as typeof EventSource,
    });
    const got: unknown[] = [];
    b.on('chat:voice', (p) => got.push(p));
    b.emitLocal('chat:voice', { text: 'hi', error: null });
    expect(got).toEqual([{ text: 'hi', error: null }]);
  });
});

describe('desktop-only commands in the browser', () => {
  it('opens the in-page check-in, downloads instead of Finder, copies setup steps to the browser clipboard', async () => {
    const f = fakeFetch((url, init) => {
      const body = JSON.parse((init?.body as string) ?? '{}') as { name: string };
      if (body.name === 'get_setup_guide')
        return json({
          ok: true,
          data: { version: 2, steps: [{ key: 'web.enable', body: 'STEP TEXT' }] },
          changes: [],
        });
      return json({ ok: false, error: { code: 'forbidden', message: 'no' } });
    });
    const b = createWebBridge({ fetch: f.fn });
    registerDesktopOnly(b);

    expect(await b.run('open_quick_checkin', { checkinId: 'C1' })).toMatchObject({ ok: true });
    expect(useWebUi.getState().checkin).toMatchObject({ open: true, checkinId: 'C1' });
    await b.run('close_quick_checkin', {});
    expect(useWebUi.getState().checkin.open).toBe(false);

    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    expect(await b.run('reveal_in_finder', { path: '/data/exports/x.anios.json' })).toMatchObject({
      ok: true,
    });
    expect((click.mock.contexts[0] as HTMLAnchorElement).getAttribute('href')).toBe(
      `/api/file?path=${encodeURIComponent('/data/exports/x.anios.json')}`,
    );

    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    expect(await b.run('copy_setup_guide_item', { key: 'web.enable' })).toMatchObject({ ok: true });
    expect(writeText).toHaveBeenCalledWith('STEP TEXT');
    // none of these reached the Mac except the guide read
    expect(f.calls.map((c) => JSON.parse(c.init!.body as string).name)).toEqual(['get_setup_guide']);
  });

  it('records voice in the browser (start → stop → transcribe for chat)', async () => {
    const f = fakeFetch(() => json({ ok: true, data: { text: 'add task call mom' }, changes: [] }));
    const b = createWebBridge({ fetch: f.fn });
    registerDesktopOnly(b);
    (window as unknown as { ani: unknown }).ani = b;
    const stopTrack = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: async () => ({ getTracks: () => [{ stop: stopTrack }] }) },
      configurable: true,
    });
    class FakeRecorder {
      static isTypeSupported = (m: string) => m === 'audio/webm';
      mimeType = 'audio/webm';
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {}
      stop() {
        this.ondataavailable?.({ data: new Blob([new Uint8Array(4000)], { type: 'audio/webm' }) });
        this.onstop?.();
      }
    }
    vi.stubGlobal('MediaRecorder', FakeRecorder);
    const voice: unknown[] = [];
    const states: unknown[] = [];
    b.on('chat:voice', (p) => voice.push(p));
    b.on('capture:voice', (p) => states.push(p));
    vi.useFakeTimers({ toFake: ['Date'] });
    expect(await b.run('start_voice_capture', { purpose: 'chat' })).toMatchObject({
      ok: true,
      data: { action: 'started' },
    });
    vi.setSystemTime(Date.now() + 3000);
    expect(await b.run('start_voice_capture', { purpose: 'chat' })).toMatchObject({
      ok: true,
      data: { action: 'saved' },
    });
    vi.useRealTimers();
    expect(states).toMatchObject([{ state: 'recording' }, { state: 'idle' }]);
    expect(voice).toEqual([{ text: 'add task call mom', error: null }]);
    const sent = JSON.parse(f.calls[0]!.init!.body as string) as {
      name: string;
      input: { data: { $bytes: string } };
    };
    expect(sent.name).toBe('transcribe_audio');
    expect(sent.input.data.$bytes.length).toBeGreaterThan(1000);
    expect(stopTrack).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('hides desktop-only Settings sections in the web version only', () => {
    const mods = {
      './a.tsx': { default: () => null, section: { id: 'a', title: 'A', order: 1 } },
      './hotkeys.tsx': {
        default: () => null,
        section: { id: 'hotkeys', title: 'H', order: 2, desktopOnly: true },
      },
    };
    expect(collectSections(mods).map((s) => s.id)).toEqual(['a', 'hotkeys']);
    expect(isWeb()).toBe(false);
    (globalThis as { __aniWeb?: boolean }).__aniWeb = true;
    expect(isWeb()).toBe(true);
    expect(collectSections(mods).map((s) => s.id)).toEqual(['a']);
  });
});
