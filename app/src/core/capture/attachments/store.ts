import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { ulid } from 'ulid';
import { CaptureError } from '../errors.js';
import { silentLogger, systemClock, type AppPaths, type Clock, type Logger } from '../types.js';
import {
  canonicalFormat,
  detectType,
  extensionOf,
  sanitizeDisplayName,
  type AttachmentKind,
  type DetectedType,
} from './fileTypes.js';
import type { ImageConverter } from './heic.js';

export const MiB = 1024 * 1024;

export const DEFAULT_SIZE_LIMITS: Record<AttachmentKind, number> = {
  audio: 200 * MiB,
  image: 30 * MiB,
  file: 100 * MiB,
};

export interface AttachmentStoreOptions {
  paths: AppPaths;
  clock?: Clock;
  logger?: Logger;
  /** Defaults to ulid(clock.now()). */
  newId?: () => string;
  limits?: Partial<Record<AttachmentKind, number>>;
  /** HEIC → JPEG preview converter; `null` disables previews. */
  imageConverter?: ImageConverter | null;
  previewMaxPx?: number;
}

export interface SaveAttachmentInput {
  /** In-memory bytes (clipboard, MediaRecorder). Exactly one of data/sourcePath. */
  data?: Uint8Array;
  /** Absolute path to a user-picked / dropped file. It is copied, never moved. */
  sourcePath?: string;
  originalName?: string;
  declaredMime?: string;
  /** Reject anything whose detected kind is not in this list. */
  expectKind?: AttachmentKind | readonly AttachmentKind[];
}

export interface StoredAttachment {
  id: string;
  kind: AttachmentKind;
  ext: string;
  mime: string;
  size: number;
  sha256: string;
  /** POSIX path relative to the attachments root: `YYYY/MM/<ulid>.<ext>`. Store this in the DB. */
  relPath: string;
  absPath: string;
  /** Sanitised display name (metadata only; never used on disk). */
  originalName: string;
  previewRelPath?: string;
  createdAt: string;
}

const REL_PATH_RE = /^\d{4}\/\d{2}\/[0-9A-HJKMNP-TV-Z]{26}(?:\.preview)?\.[a-z0-9]{1,10}$/;
const HEAD_BYTES = 64;

export class AttachmentStore {
  readonly root: string;
  private readonly clock: Clock;
  private readonly logger: Logger;
  private readonly newId: () => string;
  private readonly limits: Record<AttachmentKind, number>;
  private readonly converter: ImageConverter | null;
  private readonly previewMaxPx: number;

  constructor(opts: AttachmentStoreOptions) {
    this.root = path.resolve(opts.paths.userData, 'attachments');
    this.clock = opts.clock ?? systemClock;
    this.logger = opts.logger ?? silentLogger;
    this.newId = opts.newId ?? (() => ulid(this.clock.now().getTime()));
    this.limits = { ...DEFAULT_SIZE_LIMITS, ...opts.limits };
    this.converter = opts.imageConverter ?? null;
    this.previewMaxPx = opts.previewMaxPx ?? 2048;
  }

  limitFor(kind: AttachmentKind): number {
    return this.limits[kind];
  }

  async save(input: SaveAttachmentInput): Promise<StoredAttachment> {
    const hasData = input.data !== undefined;
    const hasPath = input.sourcePath !== undefined;
    if (hasData === hasPath) throw new CaptureError('bad_path', 'Provide exactly one of data or sourcePath.');

    let head: Uint8Array;
    let size: number;
    let sourceAbs: string | undefined;
    let originalName = input.originalName;

    if (input.data !== undefined) {
      head = input.data.subarray(0, HEAD_BYTES);
      size = input.data.byteLength;
    } else {
      sourceAbs = await this.checkSourcePath(input.sourcePath!);
      originalName ??= path.basename(input.sourcePath!);
      const st = await fsp.stat(sourceAbs);
      size = st.size;
      head = await readHead(sourceAbs, HEAD_BYTES);
    }

    if (size === 0) throw new CaptureError('empty', 'The file is empty.');
    const type = detectType(head, originalName, input.declaredMime);
    this.checkDeclaredMatches(type, originalName, input.declaredMime);
    this.checkExpectedKind(type, input.expectKind);
    const limit = this.limits[type.kind];
    if (size > limit) {
      throw new CaptureError(
        'too_large',
        `File is ${fmtMiB(size)}; the limit for ${type.kind} is ${fmtMiB(limit)}.`,
      );
    }

    const now = this.clock.now();
    const id = this.newId();
    const yyyy = String(now.getUTCFullYear()).padStart(4, '0');
    const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
    const relPath = `${yyyy}/${mm}/${id}.${type.ext}`;
    const absPath = this.resolve(relPath); // validates id/ext shape too
    await fsp.mkdir(path.dirname(absPath), { recursive: true });

    const partial = `${absPath}.partial`;
    let sha256: string;
    let written: number;
    try {
      if (input.data !== undefined) {
        sha256 = createHash('sha256').update(input.data).digest('hex');
        await fsp.writeFile(partial, input.data, { flag: 'wx' });
        written = input.data.byteLength;
      } else {
        ({ sha256, written } = await copyWithHash(sourceAbs!, partial, limit));
      }
      await fsp.rename(partial, absPath);
    } catch (err) {
      await fsp.rm(partial, { force: true });
      throw err;
    }

    const record: StoredAttachment = {
      id,
      kind: type.kind,
      ext: type.ext,
      mime: type.mime,
      size: written,
      sha256,
      relPath,
      absPath,
      originalName: sanitizeDisplayName(originalName, defaultName(type, now)),
      createdAt: now.toISOString(),
    };
    if (type.ext === 'heic') {
      const preview = await this.ensurePreview(relPath);
      if (preview) record.previewRelPath = preview;
    }
    this.logger.info('attachment saved', { id, kind: type.kind, ext: type.ext, size: written });
    return record;
  }

  /**
   * Resolve a stored relative path to an absolute path inside the store.
   * Rejects anything that is not exactly `YYYY/MM/<ulid>[.preview].<ext>`.
   */
  resolve(relPath: string): string {
    if (typeof relPath !== 'string' || relPath.includes('\0') || !REL_PATH_RE.test(relPath)) {
      throw new CaptureError('bad_path', 'Invalid attachment path.');
    }
    const abs = path.resolve(this.root, ...relPath.split('/'));
    if (!abs.startsWith(this.root + path.sep)) throw new CaptureError('bad_path', 'Invalid attachment path.');
    return abs;
  }

  previewRelPathFor(relPath: string): string {
    this.resolve(relPath);
    return relPath.replace(/\.[a-z0-9]+$/, '.preview.jpg');
  }

  /** For HEIC originals: make sure a JPEG preview exists. Returns its relPath or undefined. */
  async ensurePreview(relPath: string): Promise<string | undefined> {
    const src = this.resolve(relPath);
    if (!relPath.endsWith('.heic')) return undefined;
    const previewRel = this.previewRelPathFor(relPath);
    const dest = this.resolve(previewRel);
    if (await exists(dest)) return previewRel;
    if (!this.converter) return undefined;
    try {
      await this.converter.toJpegPreview(src, dest, this.previewMaxPx);
      return (await exists(dest)) ? previewRel : undefined;
    } catch (err) {
      this.logger.warn('heic preview failed', { relPath, error: (err as Error).message });
      await fsp.rm(dest, { force: true });
      return undefined;
    }
  }

  /** Delete an original and its preview. Missing files are ignored. */
  async remove(relPath: string): Promise<void> {
    const abs = this.resolve(relPath);
    await fsp.rm(abs, { force: true });
    if (!relPath.includes('.preview.')) {
      await fsp.rm(abs.replace(/\.[a-z0-9]+$/, '.preview.jpg'), { force: true });
    }
  }

  async sha256Of(relPath: string): Promise<string> {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(this.resolve(relPath))) hash.update(chunk as Buffer);
    return hash.digest('hex');
  }

  private async checkSourcePath(p: string): Promise<string> {
    if (typeof p !== 'string' || p.includes('\0') || !path.isAbsolute(p)) {
      throw new CaptureError('bad_path', 'File path must be absolute.');
    }
    let real: string;
    try {
      real = await fsp.realpath(p);
    } catch {
      throw new CaptureError('not_a_file', 'File not found.');
    }
    const st = await fsp.stat(real);
    if (!st.isFile()) throw new CaptureError('not_a_file', 'Not a regular file.');
    // Never copy from inside our own attachments dir (would alias records).
    // (compare real paths: /var vs /private/var, symlinked home folders…)
    const realRoot = await fsp.realpath(this.root).catch(() => this.root);
    if ([this.root, realRoot].some((r) => real === r || real.startsWith(r + path.sep))) {
      throw new CaptureError('bad_path', 'File is already a Founder OS attachment.');
    }
    return real;
  }

  private checkDeclaredMatches(type: DetectedType, originalName?: string, declaredMime?: string): void {
    // A known media extension/mime whose bytes are not that media is rejected,
    // so a broken or disguised file never reaches the transcriber/vision step.
    const declared = canonicalFormat(extensionOf(originalName)) ?? canonicalFormat(declaredMime);
    if (declared && !type.sniffed) {
      throw new CaptureError(
        'type_mismatch',
        `This file says it is .${declared} but its contents are not a valid ${declared} file.`,
      );
    }
  }

  private checkExpectedKind(type: DetectedType, expect?: AttachmentKind | readonly AttachmentKind[]): void {
    if (!expect) return;
    const list: readonly AttachmentKind[] = typeof expect === 'string' ? [expect] : expect;
    if (!list.includes(type.kind)) {
      const want = list.join(' or ');
      const supported = list.includes('audio')
        ? ' Supported audio: m4a, mp3, wav, webm.'
        : list.includes('image')
          ? ' Supported images: png, jpg, heic.'
          : '';
      throw new CaptureError(
        'unsupported_type',
        `Expected ${want}, got ${type.kind === 'file' ? 'an unsupported file' : type.kind}.${supported}`,
      );
    }
  }
}

async function readHead(abs: string, n: number): Promise<Uint8Array> {
  const fh = await fsp.open(abs, 'r');
  try {
    const buf = Buffer.alloc(n);
    const { bytesRead } = await fh.read(buf, 0, n, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

async function copyWithHash(
  src: string,
  dest: string,
  limit: number,
): Promise<{ sha256: string; written: number }> {
  const hash = createHash('sha256');
  const out = await fsp.open(dest, 'wx');
  let written = 0;
  try {
    for await (const chunk of createReadStream(src)) {
      const buf = chunk as Buffer;
      written += buf.byteLength;
      if (written > limit)
        throw new CaptureError('too_large', `File grew beyond the ${fmtMiB(limit)} limit while copying.`);
      hash.update(buf);
      await out.write(buf);
    }
    await out.sync();
  } finally {
    await out.close();
  }
  return { sha256: hash.digest('hex'), written };
}

async function exists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

function fmtMiB(n: number): string {
  return `${(n / MiB).toFixed(n < 10 * MiB ? 1 : 0)} MB`;
}

function defaultName(type: DetectedType, now: Date): string {
  const stamp = now.toISOString().slice(0, 16).replace('T', ' ');
  const label = type.kind === 'audio' ? 'Voice note' : type.kind === 'image' ? 'Image' : 'File';
  return `${label} ${stamp}.${type.ext}`;
}
