import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import type { Plugin } from 'vite';

// Strict CSP for the packaged renderer (dev needs inline scripts for React Refresh, so build-only).
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: file:; " +
  "media-src 'self' blob: file:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'";
const cspPlugin = (): Plugin => ({
  name: 'ani-csp',
  apply: 'build',
  transformIndexHtml: (html) =>
    html.replace('<!--CSP-->', `<meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
});

// Every src/ui/*.html is a renderer entry (index.html + any extra window a domain adds).
const rendererInputs = Object.fromEntries(
  readdirSync(resolve(__dirname, 'src/ui'))
    .filter((f) => f.endsWith('.html'))
    .map((f) => [f.replace(/\.html$/, ''), resolve(__dirname, 'src/ui', f)]),
);

const alias = {
  '@core': resolve(__dirname, 'src/core'),
  '@shared': resolve(__dirname, 'src/shared'),
  '@ui': resolve(__dirname, 'src/ui'),
};

export default defineConfig({
  main: {
    resolve: { alias },
    build: {
      externalizeDeps: true,
      rollupOptions: { input: { index: resolve(__dirname, 'electron/main.ts') } },
    },
  },
  preload: {
    resolve: { alias },
    build: {
      externalizeDeps: true,
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'electron/preload.ts'),
          // Narrow preload for the hidden capture recorder window only (src/ui/recorder.html); it exposes
          // window.aniRecorder (command/reply), never window.ani. See docs/INTEGRATION.md (capture).
          recorder: resolve(__dirname, 'electron/capture/recorder-preload.ts'),
        },
        // Sandboxed preloads must be CommonJS.
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src/ui'),
    resolve: { alias },
    plugins: [react(), tailwindcss(), cspPlugin()],
    build: {
      rollupOptions: { input: rendererInputs },
    },
  },
});
