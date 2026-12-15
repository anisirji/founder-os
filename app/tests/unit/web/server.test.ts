import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type ClientRequest, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webAudit, webPasskeys } from '@core/db/tables/web';
import { OAuthService } from '@core/mcp/remote/oauth';
import { startRemoteMcpServer } from '@core/mcp/remote/server';
import { setRemoteHttpHook } from '@core/mcp/remote/hook';
import { createWebController, setWebController, type WebController } from '@core/web/controller';
import { runInWebContext } from '@core/web/context';
import { createTestEnv, expectOk, type TestEnv } from '../../helpers/db';
import { fakeAccessTeam } from '../../helpers/accessJwt';
import { SoftAuthenticator } from '../../helpers/softAuthenticator';

vi.setConfig({ testTimeout: 20_000 });

interface Res {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  raw: Buffer;
}

/** HTTP to 127.0.0.1:<port> with an explicit Host header (no DNS, no cookie jar). */
function http(
  port: number,
  method: string,
  path: string,
  o: { headers?: Record<string, string>; body?: unknown } = {},
) {
  return new Promise<Res>((resolve, reject) => {
    const r = request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: {
          host: `localhost:${port}`,
          ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...o.headers,
        },
      },
      (resp) => {
        const chunks: Buffer[] = [];
        resp.on('data', (c: Buffer) => chunks.push(c));
        resp.on('end', () => {
          const raw = Buffer.concat(chunks);
          resolve({ status: resp.statusCode ?? 0, headers: resp.headers, body: raw.toString(), raw });
        });
      },
    );
    r.on('error', reject);
    if (o.body !== undefined) r.write(JSON.stringify(o.body));
    r.end();
  });
}

let env: TestEnv;
let ctl: WebController;
let dir: string;
let port: number;
let origin: string;
const notes: string[] = [];

beforeEach(async () => {
  env = createTestEnv();
  dir = mkdtempSync(join(tmpdir(), 'fos-web-'));
  const renderer = join(dir, 'renderer');
  mkdirSync(join(renderer, 'assets'), { recursive: true });
  writeFileSync(
    join(renderer, 'index.html'),
    '<!doctype html><html><head><title>app</title>' +
      '<script type="module" crossorigin src="./assets/app.js"></script>' +
      '<link rel="modulepreload" crossorigin href="./assets/shared.js">' +
      '<link rel="stylesheet" crossorigin href="./assets/app.css"></head><body></body></html>',
  );
  writeFileSync(
    join(renderer, 'weblogin.html'),
    '<!doctype html><html><head><title>login</title>' +
      '<link rel="modulepreload" crossorigin href="./assets/shared.js"></head><body></body></html>',
  );
  writeFileSync(join(renderer, 'recorder.html'), '<!doctype html><title>recorder</title>');
  writeFileSync(join(renderer, 'assets', 'app.js'), 'console.log(1)');
  writeFileSync(
    join(renderer, 'assets', 'big.js'),
    `export const x = ${JSON.stringify('founder os '.repeat(500))};`,
  );
  mkdirSync(join(renderer, 'pwa'));
  writeFileSync(join(renderer, 'pwa', 'icon-192.png'), 'png');
  mkdirSync(join(dir, 'data', 'exports'), { recursive: true });
  writeFileSync(join(dir, 'data', 'exports', 'x.anios.json'), '{"a":1}');
  writeFileSync(join(dir, 'data', 'ani.db'), 'secret db');
  notes.length = 0;
  ctl = createWebController({
    db: env.db,
    bus: env.bus,
    events: env.events,
    rendererDir: renderer,
    userData: () => join(dir, 'data'),
    localPortOverride: 0,
    notify: (t) => void notes.push(t),
  });
  setWebController(ctl);
  await env.bus.runRaw('set_preference', {
    key: 'web',
    value: {
      enabled: true,
      hostname: null,
      localPort: null,
      ownerEmail: null,
      access: { teamDomain: null, aud: null },
    },
  });
  await ctl.sync();
  port = ctl.status().local.port!;
  origin = `http://localhost:${port}`;
});

afterEach(async () => {
  setWebController(null);
  await ctl.stop();
  env.close();
  rmSync(dir, { recursive: true, force: true });
});

const csrf = () => ({ 'x-founder-os': '1', origin });
const cookieOf = (r: Res) => {
  const set = ([] as string[]).concat(r.headers['set-cookie'] ?? []);
  return set[0] ?? '';
};
const cookieHeader = (setCookie: string) => setCookie.split(';')[0]!;

/** JSON inlined into a page as `<meta name="…" content="…">` (HTML-unescaped), or undefined. */
function inlined(html: string, name: string): unknown {
  const m = new RegExp(`<meta name="${name}" content="([^"]*)"`).exec(html);
  if (!m) return undefined;
  const text = m[1]!.replace(
    /&(amp|lt|gt|quot|#39);/g,
    (_, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e]!,
  );
  return JSON.parse(text);
}

/** The sign-in page, served in place (no redirect round trip). */
function expectSignInPage(r: Res) {
  expect(r.status).toBe(200);
  expect(r.headers.location).toBeUndefined();
  expect(r.headers['cache-control']).toBe('no-store');
  expect(r.body).toContain('<title>login</title>');
  return inlined(r.body, 'fos-auth') as Record<string, unknown>;
}

/** `boot` of each sign-in response (the sign-in page starts the app in place with it) */
const boots: unknown[] = [];

async function pairAndRegister(auth: SoftAuthenticator, deviceName = 'Test phone') {
  const { code } = expectOk(await env.bus.runRaw('create_web_pairing_code', {}, { actor: 'user' })) as {
    code: string;
  };
  const opt = await http(port, 'POST', '/auth/passkey/register/options', {
    headers: csrf(),
    body: { code, deviceName },
  });
  expect(opt.status).toBe(200);
  const o = JSON.parse(opt.body) as { ceremonyId: string; options: never; grant: string };
  const ver = await http(port, 'POST', '/auth/passkey/register/verify', {
    headers: csrf(),
    body: { ceremonyId: o.ceremonyId, grant: o.grant, response: auth.register(o.options, origin) },
  });
  expect(ver.status, ver.body).toBe(200);
  boots.push((JSON.parse(ver.body) as { boot?: unknown }).boot);
  return cookieOf(ver);
}

describe('web server (local listener)', () => {
  it('pairs, registers a passkey, runs commands, streams events, logs out and signs in again', async () => {
    // signed out: the app's address shows the sign-in page in place, status inlined; API → 401
    expect(expectSignInPage(await http(port, 'GET', '/'))).toEqual({
      signedIn: false,
      passkeys: 0,
      rpId: 'localhost',
      accessEmail: null,
      browser: null,
    });
    const login = await http(port, 'GET', '/login');
    expectSignInPage(login);
    // the app's bundles ride along as inert hints (not the ones the sign-in page loads itself)
    expect(login.body).toContain('<link rel="fos-app" href="./assets/app.js" data-fos-app="entry" />');
    expect(login.body).toContain('<link rel="fos-app" href="./assets/app.css" data-fos-app="style" />');
    expect(login.body).not.toContain('rel="fos-app" href="./assets/shared.js"');
    expect(login.headers['content-security-policy']).toContain("default-src 'self'");
    expect(login.headers['x-frame-options']).toBe('DENY');
    expect(
      (await http(port, 'POST', '/api/run', { headers: csrf(), body: { name: 'ping', input: {} } })).status,
    ).toBe(401);
    expect(JSON.parse((await http(port, 'GET', '/auth/status')).body)).toMatchObject({
      signedIn: false,
      passkeys: 0,
      rpId: 'localhost',
    });

    // registration needs CSRF, then a valid pairing code from the desktop app
    expect((await http(port, 'POST', '/auth/passkey/register/options', { body: { code: 'x' } })).status).toBe(
      403,
    );
    const noCode = await http(port, 'POST', '/auth/passkey/register/options', {
      headers: csrf(),
      body: { code: 'ABCD-EFGH' },
    });
    expect(noCode.status).toBe(403);
    expect(JSON.parse(noCode.body).reason).toBe('no_code');

    const auth = new SoftAuthenticator();
    const set = await pairAndRegister(auth);
    expect(boots.at(-1)).toMatchObject({ get_preferences: { ok: true } });
    expect(set).toMatch(
      /^__Host-fos_session=[\w-]+; Path=\/; Max-Age=43\d{3}; HttpOnly; Secure; SameSite=Strict$/,
    );
    expect(notes).toEqual(['Founder OS: new web device']);
    const cookie = cookieHeader(set);
    const status = ctl.status();
    expect(status.passkeys).toMatchObject([
      { device_name: 'Test phone', rp_id: 'localhost', added_via: 'desktop' },
    ]);
    expect(status.sessions).toHaveLength(1);

    // the app itself, static assets, and nothing else
    const app = await http(port, 'GET', '/', { headers: { cookie } });
    expect(app.status).toBe(200);
    expect(app.headers['cache-control']).toBe('no-store');
    expect(app.body).toContain('<title>app</title>');
    // the first screen's preferences come inlined (no get_preferences round trip)
    const boot = inlined(app.body, 'fos-boot') as Record<
      string,
      { ok: boolean; data: Record<string, unknown> }
    >;
    expect(boot.get_preferences!.ok).toBe(true);
    expect(boot.get_preferences!.data).toHaveProperty('web');
    expect(Object.keys(boot)).toEqual(['get_preferences']);
    expect((await http(port, 'GET', '/login', { headers: { cookie } })).headers.location).toBe('/');
    const asset = await http(port, 'GET', '/assets/app.js');
    expect(asset.headers['cache-control']).toContain('immutable');
    expect((await http(port, 'GET', '/recorder.html', { headers: { cookie } })).status).toBe(404);
    // dot segments normalize to /index.html: without a session that is the sign-in page, never the app
    for (const p of ['/assets/../index.html', '/assets/%2e%2e/index.html'])
      expect((await http(port, 'GET', p)).body).not.toContain('<title>app</title>');
    expect((await http(port, 'GET', '/assets/..%2f..%2fweblogin.html')).status).toBe(404);

    // live events over SSE
    const events: string[] = [];
    let sse: ClientRequest | null = null;
    const opened = new Promise<void>((resolve) => {
      sse = request(
        { host: '127.0.0.1', port, path: '/api/events', headers: { host: `localhost:${port}`, cookie } },
        (resp) => {
          expect(resp.headers['content-type']).toContain('text/event-stream');
          resp.on('data', (c: Buffer) => {
            events.push(c.toString());
            resolve();
          });
        },
      );
      sse.end();
    });
    await opened;

    // a command from the web runs on the same bus as actor user
    const run = await http(port, 'POST', '/api/run', {
      headers: { ...csrf(), cookie },
      body: { name: 'create_task', input: { title: 'From the web' } },
    });
    const result = JSON.parse(run.body) as { ok: boolean; data: { id: string } };
    expect(result.ok).toBe(true);
    await vi.waitFor(() => expect(events.join('')).toContain('"name":"db:changed"'));
    const changed = env.emitted.find(
      (e) => e.event === 'db:changed' && (e.payload as { command: string }).command === 'create_task',
    ) as { payload: { actor: string; command: string } };
    expect(changed.payload).toMatchObject({ actor: 'user', command: 'create_task' });
    const audit = env.db.select().from(webAudit).all();
    expect(audit.find((a) => a.event === 'command')).toMatchObject({ command: 'create_task', ok: true });
    expect(audit.find((a) => a.event === 'command')!.batchId).toBeTruthy();

    // CSRF on the API: no header / wrong origin
    expect(
      (await http(port, 'POST', '/api/run', { headers: { cookie, origin }, body: { name: 'ping' } })).status,
    ).toBe(403);
    expect(
      (
        await http(port, 'POST', '/api/run', {
          headers: { cookie, 'x-founder-os': '1', origin: 'http://evil.example' },
          body: { name: 'ping' },
        })
      ).status,
    ).toBe(403);

    // desktop-only commands are refused; set_preference on web access too
    const blocked = JSON.parse(
      (
        await http(port, 'POST', '/api/run', {
          headers: { ...csrf(), cookie },
          body: { name: 'open_quick_checkin', input: {} },
        })
      ).body,
    );
    expect(blocked).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    expect(env.platform.calls.some((c) => c.fn === 'openQuickCheckin')).toBe(false);
    const pref = JSON.parse(
      (
        await http(port, 'POST', '/api/run', {
          headers: { ...csrf(), cookie },
          body: { name: 'set_preference', input: { key: 'web', value: { enabled: false } } },
        })
      ).body,
    );
    expect(pref).toMatchObject({ ok: false, error: { code: 'forbidden' } });

    // undo from the web
    const undo = JSON.parse(
      (
        await http(port, 'POST', '/api/run', {
          headers: { ...csrf(), cookie },
          body: { name: 'undo', input: {} },
        })
      ).body,
    );
    expect(undo.ok).toBe(true);

    // status from the web marks this browser; a signed-in browser can make a pairing code
    const st = runInWebContext({ sessionId: status.sessions[0]!.id, passkeyId: status.passkeys[0]!.id }, () =>
      ctl.status(),
    );
    expect(st.sessions[0]!.current).toBe(true);

    // downloads: exports only, never the database
    const dl = await http(
      port,
      'GET',
      `/api/file?path=${encodeURIComponent(join(dir, 'data', 'exports', 'x.anios.json'))}`,
      { headers: { cookie } },
    );
    expect(dl.status).toBe(200);
    expect(dl.headers['content-disposition']).toContain('x.anios.json');
    expect(
      (
        await http(port, 'GET', `/api/file?path=${encodeURIComponent(join(dir, 'data', 'ani.db'))}`, {
          headers: { cookie },
        })
      ).status,
    ).toBe(404);

    // logout ends the session and its stream
    const out = await http(port, 'POST', '/auth/logout', { headers: { ...csrf(), cookie } });
    expect(cookieOf(out)).toMatch(/Max-Age=0/);
    expect(
      (await http(port, 'POST', '/api/run', { headers: { ...csrf(), cookie }, body: { name: 'ping' } }))
        .status,
    ).toBe(401);
    (sse as ClientRequest | null)?.destroy();

    // passkey sign-in
    const lo = JSON.parse(
      (await http(port, 'POST', '/auth/passkey/login/options', { headers: csrf(), body: {} })).body,
    );
    const lv = await http(port, 'POST', '/auth/passkey/login/verify', {
      headers: csrf(),
      body: { ceremonyId: lo.ceremonyId, response: auth.authenticate(lo.options, origin) },
    });
    expect(lv.status, lv.body).toBe(200);
    const cookie2 = cookieHeader(cookieOf(lv));
    expect((await http(port, 'GET', '/', { headers: { cookie: cookie2 } })).status).toBe(200);

    // removing the passkey in Settings signs the device out
    expectOk(await env.bus.runRaw('revoke_web_passkey', { id: status.passkeys[0]!.id }, { actor: 'user' }));
    expect(expectSignInPage(await http(port, 'GET', '/', { headers: { cookie: cookie2 } }))).toMatchObject({
      signedIn: false,
    });
    const events2 = env.db
      .select()
      .from(webAudit)
      .all()
      .map((a) => a.event);
    expect(events2).toEqual(
      expect.arrayContaining(['pair_code', 'register', 'login', 'logout', 'denied', 'passkey_revoked']),
    );
  });

  it('sends bundles compressed and caches public files outside /assets for a day (HTML never)', async () => {
    const big = await http(port, 'GET', '/assets/big.js');
    const plain = big.body;
    expect(big.headers['content-encoding']).toBeUndefined();
    expect(big.headers.vary).toBe('accept-encoding');
    const br = await http(port, 'GET', '/assets/big.js', {
      headers: { 'accept-encoding': 'gzip, deflate, br' },
    });
    expect(br.headers['content-encoding']).toBe('br');
    expect(br.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(Number(br.headers['content-length'])).toBe(br.raw.length);
    expect(br.raw.length).toBeLessThan(plain.length / 10);
    expect(brotliDecompressSync(br.raw).toString()).toBe(plain);
    // second request comes from the in-memory copy, same bytes
    const br2 = await http(port, 'GET', '/assets/big.js', { headers: { 'accept-encoding': 'br' } });
    expect(br2.raw.equals(br.raw)).toBe(true);
    const gz = await http(port, 'GET', '/assets/big.js', { headers: { 'accept-encoding': 'gzip' } });
    expect(gz.headers['content-encoding']).toBe('gzip');
    expect(gunzipSync(gz.raw).toString()).toBe(plain);
    const refused = await http(port, 'GET', '/assets/big.js', {
      headers: { 'accept-encoding': 'br;q=0, gzip;q=0' },
    });
    expect(refused.headers['content-encoding']).toBeUndefined();
    const head = await http(port, 'HEAD', '/assets/big.js', { headers: { 'accept-encoding': 'br' } });
    expect(head.headers['content-length']).toBe(br.headers['content-length']);
    expect(head.raw.length).toBe(0);
    // tiny files and images go out as they are
    const tiny = await http(port, 'GET', '/assets/app.js', { headers: { 'accept-encoding': 'br' } });
    expect(tiny.headers['content-encoding']).toBeUndefined();
    const icon = await http(port, 'GET', '/pwa/icon-192.png', { headers: { 'accept-encoding': 'br' } });
    expect(icon.headers['content-encoding']).toBeUndefined();
    expect(icon.headers['cache-control']).toBe('public, max-age=86400');
    expect((await http(port, 'GET', '/login')).headers['cache-control']).toBe('no-store');
  });

  it('redirects 127.0.0.1 to localhost and refuses other Host headers', async () => {
    const r = await http(port, 'GET', '/login', { headers: { host: `127.0.0.1:${port}` } });
    expect(r.status).toBe(302);
    expect(r.headers.location).toBe(`http://localhost:${port}/login`);
    expect((await http(port, 'GET', '/login', { headers: { host: `evil.example:${port}` } })).status).toBe(
      403,
    );
  });

  it('remembers a browser without a passkey: pairing code + password, password again on every new sign-in', async () => {
    const all = (r: Res) => ([] as string[]).concat(r.headers['set-cookie'] ?? []);
    const named = (r: Res, name: string) => all(r).find((c) => c.startsWith(`${name}=`)) ?? '';
    const newCode = async () =>
      (expectOk(await env.bus.runRaw('create_web_pairing_code', {}, { actor: 'user' })) as { code: string })
        .code;
    // needs a valid pairing code from the Mac and a password of at least 4 characters
    expect(
      (
        await http(port, 'POST', '/auth/device/trust', {
          headers: csrf(),
          body: { code: 'AAAA-AAAA', deviceName: 'Old laptop', password: '1234' },
        })
      ).status,
    ).toBe(403);
    const code = await newCode();
    expect(
      (
        await http(port, 'POST', '/auth/device/trust', {
          headers: csrf(),
          body: { code, deviceName: 'Old laptop', password: '12' },
        })
      ).status,
    ).toBe(400);
    const ok = await http(port, 'POST', '/auth/device/trust', {
      headers: csrf(),
      body: { code, deviceName: 'Old laptop', password: '4821' },
    });
    expect(ok.status, ok.body).toBe(200);
    const device = named(ok, '__Host-fos_device');
    expect(device).toMatch(/HttpOnly/i);
    expect(device).toMatch(/Secure/i);
    expect(device).toMatch(/SameSite=Strict/i);
    expect(named(ok, '__Host-fos_session')).not.toBe('');
    expect(ctl.status().pairing.active).toBe(false); // single use
    expect(ctl.status().passkeys).toEqual([
      expect.objectContaining({ device_name: 'Old laptop', kind: 'browser' }),
    ]);
    expect(notes).toContain('Founder OS: new web device');
    // the password is stored hashed only
    const row = env.db.select().from(webPasskeys).get()!;
    expect(row.passwordHash).toMatch(/^scrypt\$/);
    expect(row.passwordHash).not.toContain('4821');

    // session gone: the device cookie alone does NOT sign in…
    const deviceOnly = { cookie: cookieHeader(device) };
    const page = expectSignInPage(await http(port, 'GET', '/', { headers: deviceOnly }));
    expect(page).toMatchObject({ signedIn: false, browser: { deviceName: 'Old laptop' } });
    expect(await http(port, 'GET', '/', { headers: deviceOnly })).not.toHaveProperty(
      'body',
      expect.stringContaining('fos-boot'),
    );
    expect(
      (
        await http(port, 'POST', '/api/run', {
          headers: { ...csrf(), ...deviceOnly },
          body: { name: 'ping', input: {} },
        })
      ).status,
    ).toBe(401);
    // …the sign-in page asks for this browser's password
    expect(JSON.parse((await http(port, 'GET', '/auth/status', { headers: deviceOnly })).body)).toMatchObject(
      {
        signedIn: false,
        passkeys: 0,
        browser: { deviceName: 'Old laptop' },
      },
    );
    const wrong = await http(port, 'POST', '/auth/device/unlock', {
      headers: { ...csrf(), ...deviceOnly },
      body: { password: '0000' },
    });
    expect(wrong.status).toBe(401);
    expect(JSON.parse(wrong.body)).toMatchObject({ attemptsLeft: 4 });
    const unlocked = await http(port, 'POST', '/auth/device/unlock', {
      headers: { ...csrf(), ...deviceOnly },
      body: { password: '4821' },
    });
    expect(unlocked.status).toBe(200);
    const fresh = named(unlocked, '__Host-fos_session');
    expect(
      (
        await http(port, 'POST', '/api/run', {
          headers: { ...csrf(), cookie: cookieHeader(fresh) },
          body: { name: 'ping', input: {} },
        })
      ).status,
    ).toBe(200);
    // a forged device cookie is not remembered
    const id = cookieHeader(device).split('=')[1]!.split('.')[0]!;
    expect(
      JSON.parse(
        (await http(port, 'GET', '/auth/status', { headers: { cookie: `__Host-fos_device=${id}.forged` } }))
          .body,
      ),
    ).toMatchObject({ browser: null });

    // sign out ends the session but keeps the browser (password next time)
    expect(
      (await http(port, 'POST', '/auth/logout', { headers: { ...csrf(), cookie: cookieHeader(fresh) } }))
        .status,
    ).toBe(200);
    expect(JSON.parse((await http(port, 'GET', '/auth/status', { headers: deviceOnly })).body)).toMatchObject(
      {
        browser: { deviceName: 'Old laptop' },
      },
    );
    // "forget this browser" revokes it
    const forgot = await http(port, 'POST', '/auth/device/forget', { headers: { ...csrf(), ...deviceOnly } });
    expect(named(forgot, '__Host-fos_device')).toMatch(/Max-Age=0/i);
    expect(ctl.status().passkeys).toEqual([]);
  });

  it('locks a remembered browser out after 5 wrong passwords', async () => {
    const { code } = expectOk(await env.bus.runRaw('create_web_pairing_code', {}, { actor: 'user' })) as {
      code: string;
    };
    const ok = await http(port, 'POST', '/auth/device/trust', {
      headers: csrf(),
      body: { code, password: 'pass' },
    });
    const device = ([] as string[])
      .concat(ok.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith('__Host-fos_device='))!;
    const h = { ...csrf(), cookie: cookieHeader(device) };
    const statuses: number[] = [];
    for (let i = 0; i < 5; i += 1)
      statuses.push(
        (await http(port, 'POST', '/auth/device/unlock', { headers: h, body: { password: 'nope' } })).status,
      );
    expect(statuses).toEqual([401, 401, 401, 401, 403]);
    // even the right password no longer works; the Mac is told
    expect(
      (await http(port, 'POST', '/auth/device/unlock', { headers: h, body: { password: 'pass' } })).status,
    ).toBe(403);
    expect(ctl.status().passkeys).toEqual([]);
    expect(notes).toContain('Founder OS: web browser locked out');
  });

  it('a remembered browser can be revoked from the Mac', async () => {
    const { code } = expectOk(await env.bus.runRaw('create_web_pairing_code', {}, { actor: 'user' })) as {
      code: string;
    };
    const ok = await http(port, 'POST', '/auth/device/trust', {
      headers: csrf(),
      body: { code, password: 'pass' },
    });
    const device = ([] as string[])
      .concat(ok.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith('__Host-fos_device='))!;
    const [pk] = ctl.status().passkeys;
    expectOk(await env.bus.runRaw('revoke_web_passkey', { id: pk!.id }, { actor: 'user' }));
    expect(
      (
        await http(port, 'POST', '/auth/device/unlock', {
          headers: { ...csrf(), cookie: cookieHeader(device) },
          body: { password: 'pass' },
        })
      ).status,
    ).toBe(403);
  });

  it('rate limits pairing-code guesses', async () => {
    await env.bus.runRaw('create_web_pairing_code', {}, { actor: 'user' });
    const codes: number[] = [];
    for (let i = 0; i < 12; i += 1)
      codes.push(
        (
          await http(port, 'POST', '/auth/passkey/register/options', {
            headers: csrf(),
            body: { code: 'AAAA-AAAA' },
          })
        ).status,
      );
    expect(codes.slice(0, 10).every((c) => c === 403)).toBe(true);
    expect(codes.slice(10)).toEqual([429, 429]);
    // the code itself died after 5 wrong guesses
    expect(ctl.status().pairing.active).toBe(false);
  });

  it('refuses AI / MCP actors for device management', async () => {
    const r = await env.bus.runRaw('create_web_pairing_code', {}, { actor: 'mcp' });
    expect(r).toMatchObject({ ok: false, error: { code: 'forbidden' } });
  });

  it('stops serving when the web version is switched off', async () => {
    await env.bus.runRaw('set_preference', {
      key: 'web',
      value: {
        enabled: false,
        hostname: null,
        localPort: null,
        ownerEmail: null,
        access: { teamDomain: null, aud: null },
      },
    });
    await ctl.sync();
    expect(ctl.status().local.port).toBeNull();
  });
});

describe('web server through the tunnel hook (Cloudflare Access)', () => {
  it('requires the Access JWT on UI/API/auth paths but leaves MCP, OAuth and well-known paths alone', async () => {
    const team = fakeAccessTeam();
    await ctl.stop();
    ctl = createWebController({
      db: env.db,
      bus: env.bus,
      events: env.events,
      rendererDir: join(dir, 'renderer'),
      fetch: team.fetch,
    });
    await env.bus.runRaw('set_preference', {
      key: 'web',
      value: {
        enabled: true,
        hostname: 'os.example.com',
        localPort: null,
        ownerEmail: 'owner@example.com',
        access: { teamDomain: 'team', aud: 'AUD-1' },
      },
    });
    await ctl.sync();
    // a stand-in for the remote listener: hook first, then "MCP" for whatever it leaves
    const srv: Server = createServer((req, res) => {
      void ctl.remoteHook(req, res, { publicUrl: 'https://os.example.com' }).then((handled) => {
        if (!handled) {
          res.writeHead(299);
          res.end('mcp');
        }
      });
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const p = (srv.address() as { port: number }).port;
    try {
      const get = (path: string, headers: Record<string, string> = {}) =>
        http(p, 'GET', path, { headers: { host: 'os.example.com', ...headers } });
      for (const path of ['/', '/login', '/api/events', '/auth/status', '/assets/app.js'])
        expect((await get(path)).status, path).toBe(403);
      for (const path of [
        '/mcp',
        '/oauth/authorize',
        '/oauth/token',
        '/.well-known/oauth-authorization-server',
      ])
        expect((await get(path)).status, path).toBe(299);
      expect((await get('/healthz')).status).toBe(200);

      const jwt = team.token({ aud: ['AUD-1'], email: 'owner@example.com' });
      const ok = await get('/auth/status', { 'cf-access-jwt-assertion': jwt });
      expect(ok.status).toBe(200);
      expect(JSON.parse(ok.body)).toMatchObject({ rpId: 'os.example.com', accessEmail: 'owner@example.com' });
      expect(ok.headers['strict-transport-security']).toBeTruthy();
      const wrong = team.token({ aud: ['AUD-1'], email: 'intruder@example.com' });
      expect((await get('/auth/status', { 'cf-access-jwt-assertion': wrong })).status).toBe(403);
      expect(ctl.status().access).toMatchObject({
        configured: true,
        last_ok: { email: 'owner@example.com' },
      });
      expect(
        env.db
          .select()
          .from(webAudit)
          .all()
          .some((a) => a.event === 'access_denied'),
      ).toBe(true);
    } finally {
      await new Promise<void>((r) => srv.close(() => r()));
    }
  });
});

describe('web version on the real remote MCP listener', () => {
  it('serves the web UI through the hook while /mcp and OAuth keep their own auth (and Host is still checked)', async () => {
    const oauth = new OAuthService({
      db: env.db,
      getKey: () => Buffer.alloc(32, 7),
      allowedScopes: () => ['tools:core'],
    });
    const remote = await startRemoteMcpServer({
      port: 0,
      publicUrl: () => 'https://os.example.com',
      oauth,
      commands: [],
      runCommand: async () => ({ ok: false, error: { code: 'x', message: 'x' } }),
      toolsForScopes: () => new Set(),
    });
    try {
      // the controller installed its hook on sync() (web enabled in beforeEach)
      const get = (path: string, host = 'os.example.com') =>
        http(remote.port, 'GET', path, { headers: { host } });
      expect(expectSignInPage(await get('/'))).toMatchObject({ rpId: 'os.example.com' });
      expect((await get('/login')).status).toBe(200);
      expect(JSON.parse((await get('/auth/status')).body)).toMatchObject({ rpId: 'os.example.com' });
      const mcp = await http(remote.port, 'POST', '/mcp', { headers: { host: 'os.example.com' }, body: {} });
      expect(mcp.status).toBe(401);
      expect(mcp.headers['www-authenticate']).toContain('resource_metadata');
      expect((await get('/.well-known/oauth-authorization-server')).status).toBe(200);
      expect((await get('/login', 'evil.example')).status).toBe(403);
      // web version off → the hook is removed and the listener is MCP-only again
      await env.bus.runRaw('set_preference', {
        key: 'web',
        value: {
          enabled: false,
          hostname: null,
          localPort: null,
          ownerEmail: null,
          access: { teamDomain: null, aud: null },
        },
      });
      await ctl.sync();
      expect((await get('/login')).status).toBe(404);
    } finally {
      setRemoteHttpHook(null);
      await remote.stop();
    }
  });
});
