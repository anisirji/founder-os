import { createRequire } from 'node:module';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * DECISIONS 27: the app is "Founder OS". No user-facing string may say the old name. Internal identifiers
 * (window.ani, ANI_* env vars, ani_* tables, @ani-os/* package names, the .anios.json extension) are kept on
 * purpose and are not matched here — see docs/INTEGRATION.md "Rename: what was not renamed".
 */
const APP = resolve(import.meta.dirname, '../../..');
const ROOTS = [
  'src',
  'electron',
  'resources',
  'scripts',
  'build',
  'electron-builder.config.cjs',
  'package.json',
];
const TEXT = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.json',
  '.html',
  '.css',
  '.md',
  '.plist',
  '.txt',
  '.sql',
]);
/** "Ani OS", "Ani OS" with a no-break space or &nbsp;, any case. */
const OLD_NAME = /\bani(?:\s|\u00a0|&nbsp;)+os\b/i;

/** Files allowed to mention the old name, and why. Keep this list short. */
const ALLOWLIST: Record<string, string> = {
  'src/core/platform/dataDir.ts': 'comment explaining the pre-rename data folder',
  'src/core/platform/renameNotice.ts': 'one-time "your data moved over from Ani OS" notice',
};

function walk(p: string, out: string[]): void {
  const st = statSync(p);
  if (st.isDirectory()) {
    for (const e of readdirSync(p)) if (e !== 'node_modules') walk(join(p, e), out);
  } else if (TEXT.has(extname(p))) out.push(p);
}

describe('rename: no "Ani OS" in shipped sources', () => {
  it('src/, electron/, resources/, scripts/, build/ and packaging config never say the old name', () => {
    const files: string[] = [];
    for (const r of ROOTS) walk(join(APP, r), files);
    expect(files.length).toBeGreaterThan(100);
    const hits: string[] = [];
    for (const f of files) {
      const rel = relative(APP, f);
      if (rel in ALLOWLIST) continue;
      readFileSync(f, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (OLD_NAME.test(line)) hits.push(`${rel}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(hits).toEqual([]);
  });

  it('every allowlisted file still exists and still needs its entry', () => {
    for (const rel of Object.keys(ALLOWLIST)) {
      expect(OLD_NAME.test(readFileSync(join(APP, rel), 'utf8')), rel).toBe(true);
    }
  });

  it('packaging identity is Founder OS', () => {
    const pkg = JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8')) as Record<string, string>;
    expect(pkg.productName).toBe('Founder OS');
    expect(pkg.name).toBe('founder-os');
    const builder = createRequire(import.meta.url)(join(APP, 'electron-builder.config.cjs')) as Record<
      string,
      unknown
    >;
    expect(builder.productName).toBe('Founder OS');
    expect(builder.appId).toBe('com.founderos.app');
  });
});
