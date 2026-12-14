/**
 * ZIP bundles: `manifest.anios.json` (same format as a plain .anios.json) + attachment files.
 */
import { createHash } from 'node:crypto';
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { isSafeBundlePath } from './validate';

export const MANIFEST_NAME = 'manifest.anios.json';
/** Default cap on total uncompressed size of a bundle (zip-bomb guard). */
export const DEFAULT_MAX_BUNDLE_BYTES = 1024 * 1024 * 1024;

export class BundleError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'BundleError';
  }
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** ZIP local-file-header magic "PK\x03\x04" (or "PK\x05\x06" for an empty archive). */
export function isZip(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06))
  );
}

export interface ReadBundle {
  manifestText: string;
  /** Files keyed by path relative to the manifest's folder (manifest excluded). */
  files: Map<string, Uint8Array>;
}

export function readBundle(bytes: Uint8Array, opts: { maxTotalBytes?: number } = {}): ReadBundle {
  const max = opts.maxTotalBytes ?? DEFAULT_MAX_BUNDLE_BYTES;
  let total = 0;
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes, {
      filter: (f) => {
        if (f.name.endsWith('/')) return false;
        if (f.name.startsWith('__MACOSX/') || f.name.split('/').pop() === '.DS_Store') return false;
        total += f.originalSize;
        if (total > max)
          throw new BundleError('bundle_too_large', `Bundle is larger than ${max} bytes uncompressed`);
        return true;
      },
    });
  } catch (e) {
    if (e instanceof BundleError) throw e;
    throw new BundleError('invalid_zip', `Not a readable ZIP file: ${(e as Error).message}`);
  }
  const names = Object.keys(entries);
  for (const n of names) {
    if (!isSafeBundlePath(n)) throw new BundleError('unsafe_path', `Unsafe path in ZIP: "${n}"`);
  }
  const manifestName =
    names.find((n) => n === MANIFEST_NAME) ??
    names.find((n) => !n.includes('/') && n.endsWith('.anios.json')) ??
    names.find((n) => n === 'manifest.json') ??
    // Finder "Compress" puts everything in one top-level folder.
    names.find((n) => n.split('/').length === 2 && n.endsWith(`/${MANIFEST_NAME}`));
  if (!manifestName) {
    throw new BundleError('missing_manifest', `ZIP has no ${MANIFEST_NAME} at its root`);
  }
  const prefix = manifestName.includes('/') ? manifestName.slice(0, manifestName.lastIndexOf('/') + 1) : '';
  const files = new Map<string, Uint8Array>();
  for (const n of names) {
    if (n === manifestName || !n.startsWith(prefix)) continue;
    files.set(n.slice(prefix.length), entries[n]!);
  }
  return { manifestText: strFromU8(entries[manifestName]!), files };
}

/** Build a ZIP bundle. Attachments are stored (already-compressed media), the manifest deflated. */
export function writeBundle(
  manifest: unknown,
  files: ReadonlyMap<string, Uint8Array> | Record<string, Uint8Array>,
): Uint8Array {
  const zippable: Zippable = {
    [MANIFEST_NAME]: [strToU8(JSON.stringify(manifest, null, 2) + '\n'), { level: 6 }],
  };
  const iter = files instanceof Map ? files.entries() : Object.entries(files);
  for (const [path, bytes] of iter) {
    if (!isSafeBundlePath(path) || path === MANIFEST_NAME) {
      throw new BundleError('unsafe_path', `Cannot add "${path}" to a bundle`);
    }
    zippable[path] = [bytes, { level: 0 }];
  }
  return zipSync(zippable, { mtime: new Date('2026-01-01T00:00:00Z') });
}
