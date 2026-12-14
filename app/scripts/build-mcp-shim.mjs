// Bundles the MCP stdio shim (src/core/mcp/shim/main.ts) into one self-contained CommonJS file, so it can
// ship in the app's Resources (electron-builder extraResources → Contents/Resources/mcp/founder-os-mcp.cjs) and
// run under the app binary with ELECTRON_RUN_AS_NODE=1 or under system Node. Moved from worktree/mcp.
//   node scripts/build-mcp-shim.mjs [outfile]   (default out/mcp/founder-os-mcp.cjs)
import { build } from 'esbuild';
import { chmod } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const outfile = resolve(root, process.argv[2] ?? 'out/mcp/founder-os-mcp.cjs');

await build({
  entryPoints: [resolve(root, 'src/core/mcp/shim/main.ts')],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  minify: true,
  legalComments: 'none',
  banner: { js: '#!/usr/bin/env node' },
  logLevel: 'warning',
});
await chmod(outfile, 0o755);
console.log(`built ${outfile}`);
