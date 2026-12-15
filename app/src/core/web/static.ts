import { createReadStream, readFile, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import type { ServerResponse } from 'node:http';
import { brotliCompress, constants as zlib, gzip } from 'node:zlib';

/** Content Security Policy of the web version (same spirit as the desktop renderer's, plus web-only bits). */
export const WEB_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export function securityHeaders(secure: boolean): Record<string, string> {
  return {
    'content-security-policy': WEB_CSP,
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': 'same-origin',
    'permissions-policy': 'microphone=(self), camera=(), geolocation=(), payment=(), usb=()',
    ...(secure ? { 'strict-transport-security': 'max-age=31536000' } : {}),
  };
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
};

/** Absolute file for a URL path inside `root`, or null (traversal, dotfiles, missing, directories). */
export function resolveStatic(root: string, urlPath: string): string | null {
  let rel: string;
  try {
    rel = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (rel.includes('\0') || rel.split('/').some((seg) => seg.startsWith('.'))) return null;
  const file = normalize(join(root, rel));
  if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) return null;
  try {
    return statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

/** Text types worth compressing (the bundles are most of the bytes that cross the tunnel). */
const COMPRESSIBLE = new Set([
  '.js',
  '.mjs',
  '.css',
  '.json',
  '.webmanifest',
  '.svg',
  '.map',
  '.txt',
  '.wasm',
]);
type Encoding = 'br' | 'gzip';
/** compressed bodies by file + mtime + size + encoding (hashed bundles never change; a rebuild changes mtime) */
const compressedCache = new Map<string, Promise<Buffer>>();
const MAX_COMPRESS_BYTES = 16 * 1024 * 1024;

/** Preferred encoding the client accepts (`br` > `gzip`), or null. Quality values of 0 are refusals. */
export function pickEncoding(acceptEncoding: string | undefined): Encoding | null {
  if (!acceptEncoding) return null;
  const ok = new Set(
    acceptEncoding
      .split(',')
      .map((p) => p.trim().toLowerCase().split(';'))
      .filter(([, q]) => !q || !/^q=0(\.0*)?$/.test(q.trim()))
      .map(([name]) => name),
  );
  return ok.has('br') ? 'br' : ok.has('gzip') ? 'gzip' : null;
}

function compressFile(file: string, enc: Encoding, key: string): Promise<Buffer> {
  let p = compressedCache.get(key);
  if (!p) {
    // async zlib runs on the thread pool: the main process stays responsive while a bundle is compressed once
    p = new Promise<Buffer>((resolve, reject) =>
      readFile(file, (err, raw) => {
        if (err) return reject(err);
        const done = (e: Error | null, out: Buffer) => (e ? reject(e) : resolve(out));
        if (enc === 'br')
          brotliCompress(
            raw,
            {
              params: {
                [zlib.BROTLI_PARAM_QUALITY]: 9,
                [zlib.BROTLI_PARAM_MODE]: zlib.BROTLI_MODE_TEXT,
                [zlib.BROTLI_PARAM_SIZE_HINT]: raw.length,
              },
            },
            done,
          );
        else gzip(raw, { level: 9 }, done);
      }),
    );
    compressedCache.set(key, p);
    p.catch(() => compressedCache.delete(key));
  }
  return p;
}

/** Cache policy of a static response: hashed bundles forever, other public files (icons, manifest) a day. */
export type StaticCache = 'immutable' | 'public' | 'no-store';
const CACHE_CONTROL: Record<StaticCache, string> = {
  immutable: 'public, max-age=31536000, immutable',
  public: 'public, max-age=86400',
  'no-store': 'no-store',
};

/**
 * Sends a static file with type, cache and security headers. With `acceptEncoding` (the request's header), text
 * files are sent brotli/gzip-compressed (compressed once, then from memory).
 */
export function sendStatic(
  res: ServerResponse,
  file: string,
  o: {
    secure: boolean;
    immutable?: boolean;
    cache?: StaticCache;
    method?: string;
    status?: number;
    acceptEncoding?: string;
  },
): void {
  const ext = extname(file).toLowerCase();
  const type = TYPES[ext] ?? 'application/octet-stream';
  const st = statSync(file);
  const headers: Record<string, string> = {
    'content-type': type,
    'cache-control': CACHE_CONTROL[o.cache ?? (o.immutable ? 'immutable' : 'no-store')],
    ...securityHeaders(o.secure),
  };
  const enc = COMPRESSIBLE.has(ext) ? pickEncoding(o.acceptEncoding) : null;
  if (enc && st.size >= 1024 && st.size <= MAX_COMPRESS_BYTES) {
    compressFile(file, enc, `${file}\0${st.mtimeMs}\0${st.size}\0${enc}`).then(
      (body) => {
        if (res.headersSent || res.destroyed) return;
        res.writeHead(o.status ?? 200, {
          ...headers,
          'content-encoding': enc,
          'content-length': String(body.length),
          vary: 'accept-encoding',
        });
        if (o.method === 'HEAD') res.end();
        else res.end(body);
      },
      () => sendRaw(res, file, st.size, headers, o, true),
    );
    return;
  }
  sendRaw(res, file, st.size, headers, o, !!enc || COMPRESSIBLE.has(ext));
}

function sendRaw(
  res: ServerResponse,
  file: string,
  size: number,
  headers: Record<string, string>,
  o: { method?: string; status?: number },
  vary: boolean,
): void {
  if (res.headersSent || res.destroyed) return;
  res.writeHead(o.status ?? 200, {
    ...headers,
    'content-length': String(size),
    ...(vary ? { vary: 'accept-encoding' } : {}),
  });
  if (o.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(file).pipe(res);
}

/** An HTML page built in memory (sign-in page / app shell with inlined data): never cached. */
export function sendHtml(
  res: ServerResponse,
  html: string,
  o: { secure: boolean; method?: string; headers?: Record<string, string | string[]> },
): void {
  const body = Buffer.from(html, 'utf8');
  res.writeHead(200, {
    'content-type': TYPES['.html']!,
    'content-length': String(body.length),
    'cache-control': 'no-store',
    ...securityHeaders(o.secure),
    ...o.headers,
  });
  if (o.method === 'HEAD') res.end();
  else res.end(body);
}

/** Escapes text for an HTML attribute value (double or single quoted) or element content. */
export function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}
