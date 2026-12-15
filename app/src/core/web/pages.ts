import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { escapeHtml } from './static';

/**
 * The two HTML entry pages of the web version, built per request from the renderer build (DECISIONS §34–35). Every
 * request through the tunnel costs a round trip to the Mac, so the pages carry what they would otherwise fetch:
 * - sign-in page: the sign-in status (`<meta name="fos-auth">`, read by src/ui/web/login/api.ts instead of
 *   `GET /auth/status`) and the app's bundles (`link[data-fos-app]`, inert until the page has loaded; then
 *   src/ui/web/login/enter.ts prefetches them), so the app starts from the browser cache once signed in;
 * - app shell: read-only command results the first screen needs (`<meta name="fos-boot">`, answered by the web
 *   bridge without a request).
 * Inline scripts stay forbidden (CSP `script-src 'self'`); the data is JSON in an HTML-escaped attribute.
 */

/** What the sign-in page needs to show the right form (same shape as `GET /auth/status`). */
export interface WebAuthStatus {
  signedIn: boolean;
  passkeys: number;
  rpId: string;
  accessEmail: string | null;
  /** this browser is remembered (no passkey): ask for its password */
  browser: { deviceName: string } | null;
}

export interface WebPages {
  /** sign-in page with the status inlined, or null when the UI is not built */
  login(status: WebAuthStatus): string | null;
  /** app shell with boot data inlined (wire-encoded command results by name), or null when not built */
  app(boot: Record<string, unknown>): string | null;
}

interface AppAsset {
  href: string;
  kind: 'entry' | 'module' | 'style';
}

/** Bundles the app shell loads: its entry script, module preloads and stylesheets (as Vite writes them). */
export function appAssets(indexHtml: string): AppAsset[] {
  const out: AppAsset[] = [];
  for (const m of indexHtml.matchAll(/<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/g))
    out.push({ href: m[1]!, kind: 'entry' });
  for (const m of indexHtml.matchAll(/<link\b[^>]*\brel="(modulepreload|stylesheet)"[^>]*\bhref="([^"]+)"/g))
    out.push({ href: m[2]!, kind: m[1] === 'stylesheet' ? 'style' : 'module' });
  return out.filter((a) => /^\.?\/assets\/[\w~.-]+$/.test(a.href));
}

const meta = (name: string, data: unknown) =>
  `<meta name="${name}" content="${escapeHtml(JSON.stringify(data))}" />`;

function inject(html: string, tags: string[]): string {
  const at = html.search(/<\/head>/i);
  const block = tags.map((t) => `    ${t}\n`).join('');
  return at < 0 ? block + html : `${html.slice(0, at)}${block}  ${html.slice(at)}`;
}

export function createWebPages(rendererDir: string): WebPages {
  const cache = new Map<string, { stamp: string; text: string }>();
  function read(name: string): string | null {
    const file = join(rendererDir, name);
    try {
      const st = statSync(file);
      const stamp = `${st.mtimeMs}:${st.size}`;
      const hit = cache.get(name);
      if (hit?.stamp === stamp) return hit.text;
      const text = readFileSync(file, 'utf8');
      cache.set(name, { stamp, text });
      return text;
    } catch {
      return null;
    }
  }

  return {
    login(status) {
      const html = read('weblogin.html');
      if (html === null) return null;
      const index = read('index.html') ?? '';
      // rel="fos-app" is not a real link type: nothing loads until the sign-in page asks (after its own bundles)
      const app = appAssets(index)
        .filter((a) => !html.includes(a.href))
        .map((a) => `<link rel="fos-app" href="${escapeHtml(a.href)}" data-fos-app="${a.kind}" />`);
      return inject(html, [meta('fos-auth', status), ...app]);
    },
    app(boot) {
      const html = read('index.html');
      if (html === null) return null;
      return Object.keys(boot).length ? inject(html, [meta('fos-boot', boot)]) : html;
    },
  };
}
