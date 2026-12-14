/**
 * Live demo build (`pnpm build:demo` → out/demo): the renderer as a static site for GitHub Pages, with the REAL core
 * (command bus, migrations, undo, jobs) running in the page over SQLite WebAssembly. See docs/INTEGRATION.md
 * ("Live demo").
 *
 * - `VITE_DEMO=1` selects the in-browser `window.ani` (src/ui/demo/install.ts); the desktop build never sets it.
 * - Base path: `DEMO_BASE` (default `/founder-os/`, the project Pages URL); routing is hash-based, so no 404 fallback.
 * - Node-only imports reached from the core (fs, http, child_process, Google / MCP / passkey server SDKs) resolve
 *   to browser shims in src/ui/demo/shims (calling them throws "not available in the live demo").
 * - PWA off (no manifest), strict CSP (+ 'wasm-unsafe-eval' for SQLite).
 */
import { existsSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const ui = resolve(import.meta.dirname, 'src/ui');
const outDir = resolve(import.meta.dirname, 'out/demo');
const base = process.env.DEMO_BASE ?? '/founder-os/';

const CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; " +
  "worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'";

const SHIMS: Record<string, string> = {
  'node:path': 'path.ts',
  path: 'path.ts',
  'node:crypto': 'crypto.ts',
  'node:events': 'events.ts',
  'node:async_hooks': 'async_hooks.ts',
};
const NODE_ONLY =
  /^(node:.*|better-sqlite3|@googleapis\/calendar|google-auth-library|@simplewebauthn\/server|@modelcontextprotocol\/sdk\/server\/.*|@modelcontextprotocol\/sdk\/client\/.*)$/;

const nodeShims = (): Plugin => ({
  name: 'demo-node-shims',
  enforce: 'pre',
  resolveId(id) {
    if (SHIMS[id]) return resolve(ui, 'demo/shims', SHIMS[id]);
    if (NODE_ONLY.test(id)) return resolve(ui, 'demo/shims/unavailable.ts');
    return null;
  },
});

const demoHtml = (): Plugin => ({
  name: 'demo-html',
  apply: 'build',
  transformIndexHtml: (html) =>
    html
      .replace('<!--CSP-->', `<meta http-equiv="Content-Security-Policy" content="${CSP}" />`)
      .replace(/\s*<link rel="manifest"[^>]*>/, '')
      .replace(/\s*<meta name="apple-mobile-web-app-capable"[^>]*>/, '')
      .replace(/\s*<meta name="mobile-web-app-capable"[^>]*>/, '')
      .replace(
        '<title>Founder OS</title>',
        '<title>Founder OS — live demo</title>\n    <meta name="description" content="Try Founder OS in your browser: a local-first planning, tracking and capture app. Demo data stays in your browser." />\n    <link rel="icon" type="image/png" href="./pwa/icon-192.png" />',
      ),
  closeBundle() {
    // PWA off: no manifest in the demo
    const manifest = resolve(outDir, 'manifest.webmanifest');
    if (existsSync(manifest)) rmSync(manifest);
  },
});

export default defineConfig({
  root: ui,
  base,
  plugins: [nodeShims(), react(), tailwindcss(), demoHtml()],
  resolve: {
    alias: {
      '@core': resolve(import.meta.dirname, 'src/core'),
      '@shared': resolve(import.meta.dirname, 'src/shared'),
      '@ui': ui,
    },
  },
  define: {
    'import.meta.env.VITE_DEMO': JSON.stringify('1'),
  },
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  build: {
    outDir,
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      input: { index: resolve(ui, 'index.html') },
      // Node-only modules resolve to shims that do not export every name the core imports.
      shimMissingExports: true,
      onwarn(warning, warn) {
        if (warning.code === 'SHIMMED_EXPORT' || warning.code === 'MISSING_EXPORT') return;
        warn(warning);
      },
    },
  },
});
