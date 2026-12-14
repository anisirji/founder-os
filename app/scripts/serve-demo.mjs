#!/usr/bin/env node
/**
 * Serves the built live demo (out/demo, `pnpm build:demo`) like GitHub Pages does: under a base path
 * (default /founder-os/), static files only, `/` redirects to the base.
 *   node scripts/serve-demo.mjs [--port 4173] [--base /founder-os/]
 * Used by `pnpm preview:demo` and the demo E2E test (tests/e2e-demo).
 */
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

const args = process.argv.slice(2);
const arg = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const root = resolve(import.meta.dirname, '../out/demo');
const base = arg('base', process.env.DEMO_BASE ?? '/founder-os/');
const port = Number(arg('port', process.env.PORT ?? 4173));

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

if (!existsSync(join(root, 'index.html'))) {
  console.error('out/demo is missing: run `pnpm build:demo` first.');
  process.exit(1);
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (!url.pathname.startsWith(base)) {
    res.writeHead(302, { location: base });
    return res.end();
  }
  const rel = normalize(decodeURIComponent(url.pathname.slice(base.length)) || 'index.html');
  const file = join(root, rel);
  if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    return res.end('Not found');
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
});

server.listen(port, '127.0.0.1', () => {
  const addr = server.address();
  console.log(
    `Founder OS demo: http://localhost:${typeof addr === 'object' && addr ? addr.port : port}${base}`,
  );
});
