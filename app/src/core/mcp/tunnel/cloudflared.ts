/**
 * Finding / installing cloudflared (Apache-2.0, https://github.com/cloudflare/cloudflared).
 *
 * The app does NOT bundle it (keeps the DMG ~20 MB smaller and lets the owner use a Homebrew copy). Order:
 * 1. `mcp.remote.cloudflaredPath` preference, 2. the copy the app installed in <userData>/bin/cloudflared,
 * 3. Homebrew / usual install paths. "Install cloudflared" downloads ONE pinned release asset over https from
 * GitHub, verifies its SHA-256 against the digest pinned below before extracting, and keeps it in userData.
 */
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { accessSync, constants, existsSync } from 'node:fs';
import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const CLOUDFLARED_VERSION = '2026.12.0';
/**
 * SHA-256 of `cloudflared-darwin-arm64.tgz` for the version above. Matches GitHub's asset digest
 * (api.github.com/repos/cloudflare/cloudflared/releases/tags/2026.12.0) and was re-computed from a download.
 * When bumping the version, update both.
 */
export const CLOUDFLARED_ASSETS: Record<string, { file: string; sha256: string }> = {
  'darwin-arm64': {
    file: 'cloudflared-darwin-arm64.tgz',
    sha256: '898c3fbb9660b56c1badc03e9cb978e9c503c206dc9ce611126da681de726d60',
  },
};

export const SYSTEM_CANDIDATES = ['/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared'];

export function installedBinaryPath(userData: string): string {
  return join(userData, 'bin', 'cloudflared');
}

function executable(p: string): boolean {
  try {
    accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export interface ResolvedBinary {
  path: string;
  source: 'preference' | 'installed' | 'system';
}

export function resolveCloudflared(o: {
  userData: string;
  preferencePath?: string | null;
  candidates?: string[];
}): ResolvedBinary | null {
  if (o.preferencePath)
    return executable(o.preferencePath) ? { path: o.preferencePath, source: 'preference' } : null;
  const installed = installedBinaryPath(o.userData);
  if (executable(installed)) return { path: installed, source: 'installed' };
  for (const c of o.candidates ?? SYSTEM_CANDIDATES)
    if (existsSync(c) && executable(c)) return { path: c, source: 'system' };
  return null;
}

export function assetUrl(file: string, version = CLOUDFLARED_VERSION): string {
  return `https://github.com/cloudflare/cloudflared/releases/download/${version}/${file}`;
}

export interface InstallDeps {
  userData: string;
  /** `<os>-<arch>`, default the running platform (darwin-arm64). */
  platform?: string;
  /** Download bytes (default: fetch with redirects, 2 min timeout, 80 MB cap). */
  download?: (url: string) => Promise<Uint8Array>;
  /** Extract `cloudflared` from the tgz into `dir` (default: /usr/bin/tar). */
  extract?: (tgzPath: string, dir: string) => Promise<void>;
  assets?: typeof CLOUDFLARED_ASSETS;
}

async function defaultDownload(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > 80 * 1024 * 1024) throw new Error('Download is unexpectedly large');
  return buf;
}

function defaultExtract(tgz: string, dir: string): Promise<void> {
  return new Promise((resolve, reject) =>
    execFile('/usr/bin/tar', ['-xzf', tgz, '-C', dir, 'cloudflared'], (err) =>
      err ? reject(err) : resolve(),
    ),
  );
}

/** Download, verify (SHA-256) and install cloudflared into <userData>/bin. Returns the binary path. */
export async function installCloudflared(d: InstallDeps): Promise<string> {
  const key = d.platform ?? `${process.platform}-${process.arch}`;
  const asset = (d.assets ?? CLOUDFLARED_ASSETS)[key];
  if (!asset) throw new Error(`No pinned cloudflared build for ${key}. Install it with Homebrew instead.`);
  const bytes = await (d.download ?? defaultDownload)(assetUrl(asset.file));
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== asset.sha256) throw new Error('Checksum mismatch: the downloaded cloudflared was rejected.');
  const binDir = join(d.userData, 'bin');
  const work = join(binDir, `.install-${process.pid}`);
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true, mode: 0o700 });
  try {
    const tgz = join(work, asset.file);
    await writeFile(tgz, bytes, { mode: 0o600 });
    await (d.extract ?? defaultExtract)(tgz, work);
    const extracted = join(work, 'cloudflared');
    if (!existsSync(extracted)) throw new Error('The archive did not contain cloudflared');
    await chmod(extracted, 0o755);
    const target = installedBinaryPath(d.userData);
    await rename(extracted, target);
    return target;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
