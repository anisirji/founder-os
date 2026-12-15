import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { appAssets, createWebPages } from '@core/web/pages';
import { escapeHtml, pickEncoding } from '@core/web/static';

const VITE_INDEX = `<!doctype html>
<html lang="en" class="dark">
  <head>
    <link rel="manifest" href="./manifest.webmanifest" />
    <link rel="apple-touch-icon" href="./pwa/apple-touch-icon.png" />
    <script type="module" crossorigin src="./assets/index-AbC123.js"></script>
    <link rel="modulepreload" crossorigin href="./assets/react-XY0.js">
    <link rel="modulepreload" crossorigin href="./assets/vendor~index-lw.js">
    <link rel="modulepreload" crossorigin href="https://evil.example/x.js">
    <link rel="stylesheet" crossorigin href="./assets/styles-DW.css">
  </head>
  <body><div id="root"></div></body>
</html>`;

const LOGIN = `<!doctype html>
<html><head>
    <title>Sign in · Founder OS</title>
    <script type="module" crossorigin src="./assets/weblogin-Mq.js"></script>
    <link rel="modulepreload" crossorigin href="./assets/react-XY0.js">
    <link rel="stylesheet" crossorigin href="./assets/styles-DW.css">
  </head><body><div id="root"></div></body></html>`;

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function renderer(files: Record<string, string>) {
  dir = mkdtempSync(join(tmpdir(), 'fos-pages-'));
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return createWebPages(dir);
}

const metaJson = (html: string, name: string) => {
  const m = new RegExp(`<meta name="${name}" content="([^"]*)" />`).exec(html);
  return m ? m[1]! : null;
};

describe('web pages', () => {
  it('lists the app shell bundles Vite wrote (same-origin /assets only)', () => {
    expect(appAssets(VITE_INDEX)).toEqual([
      { href: './assets/index-AbC123.js', kind: 'entry' },
      { href: './assets/react-XY0.js', kind: 'module' },
      { href: './assets/vendor~index-lw.js', kind: 'module' },
      { href: './assets/styles-DW.css', kind: 'style' },
    ]);
  });

  it('inlines the sign-in status HTML-escaped, plus the app bundles the sign-in page does not load', () => {
    const pages = renderer({ 'index.html': VITE_INDEX, 'weblogin.html': LOGIN });
    const status = {
      signedIn: false,
      passkeys: 1,
      rpId: 'os.example.com',
      accessEmail: 'o@example.com',
      browser: { deviceName: `"><script>alert('x')</script>&` },
    };
    const html = pages.login(status)!;
    const raw = metaJson(html, 'fos-auth')!;
    expect(raw).not.toMatch(/[<>"']/);
    expect(raw).toContain('&quot;&gt;&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;&amp;');
    // a browser's attribute parser gives back the exact JSON
    const unescaped = raw.replace(
      /&(amp|lt|gt|quot|#39);/g,
      (_, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e]!,
    );
    expect(JSON.parse(unescaped)).toEqual(status);
    expect(html).not.toContain('<script>alert');
    // inert hints before </head>; react + styles are already on the sign-in page
    const links = [...html.matchAll(/<link rel="fos-app" href="([^"]+)" data-fos-app="(\w+)" \/>/g)].map(
      (m) => [m[1], m[2]],
    );
    expect(links).toEqual([
      ['./assets/index-AbC123.js', 'entry'],
      ['./assets/vendor~index-lw.js', 'module'],
    ]);
    expect(html.indexOf('fos-app')).toBeLessThan(html.indexOf('</head>'));
    expect(html).not.toContain('rel="prefetch"');
  });

  it('inlines boot results into the app shell only when there are some; null when the UI is not built', () => {
    const pages = renderer({ 'index.html': VITE_INDEX });
    expect(pages.app({})).toBe(VITE_INDEX);
    const html = pages.app({ get_preferences: { ok: true, data: { name: 'A & B' }, changes: [] } })!;
    expect(metaJson(html, 'fos-boot')).toBe(
      '{&quot;get_preferences&quot;:{&quot;ok&quot;:true,&quot;data&quot;:{&quot;name&quot;:&quot;A &amp; B&quot;},&quot;changes&quot;:[]}}',
    );
    expect(
      pages.login({ signedIn: false, passkeys: 0, rpId: 'x', accessEmail: null, browser: null }),
    ).toBeNull();
  });

  it('escapes HTML and picks the best accepted encoding', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
    expect(pickEncoding('gzip, deflate, br, zstd')).toBe('br');
    expect(pickEncoding('gzip')).toBe('gzip');
    expect(pickEncoding('br;q=0, gzip;q=0.5')).toBe('gzip');
    expect(pickEncoding('identity')).toBeNull();
    expect(pickEncoding(undefined)).toBeNull();
  });
});
