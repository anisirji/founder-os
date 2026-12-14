/**
 * Synchronous attachment storage for the capture commands.
 *
 * Mutating commands must be synchronous (better-sqlite3 transactions cannot span an await), so bytes that
 * arrive through `window.ani.run('capture_audio', { data })` are written here with sync fs calls, using the
 * same rules as the capture module's async `AttachmentStore` (content sniffing, size limits,
 * `YYYY/MM/<ulid>.<ext>` layout, `.partial` + rename, never overwrite). HEIC previews are made later by the
 * `inbox.process` worker (`AttachmentStore.ensurePreview`), so capture never waits for `sips`.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { CommandError } from '../bus/types';
import {
  canonicalFormat,
  detectType,
  extensionOf,
  sanitizeDisplayName,
  type AttachmentKind,
} from '../capture/attachments/fileTypes';
import { DEFAULT_SIZE_LIMITS } from '../capture/attachments/store';
import { newId } from '../db/ids';
import { getPlatform } from '../platform';

export interface SavedAttachment {
  kind: AttachmentKind;
  /** POSIX path relative to the attachments root. */
  path: string;
  mime: string;
  size: number;
  sha256: string;
  originalName: string;
}

const REL_PATH_RE = /^\d{4}\/\d{2}\/[0-9A-HJKMNP-TV-Z]{26}(?:\.preview)?\.[a-z0-9]{1,10}$/;

/** Attachments root (`<userData>/attachments`). */
export function attachmentsRoot(): string {
  return path.resolve(getPlatform().paths.attachments);
}

/** Absolute path of a stored relative path; rejects anything that is not `YYYY/MM/<ulid>[.preview].<ext>`. */
export function resolveAttachment(relPath: string): string {
  if (typeof relPath !== 'string' || !REL_PATH_RE.test(relPath))
    throw new CommandError('validation_error', 'Invalid attachment path', 'attachment.path');
  const root = attachmentsRoot();
  const abs = path.resolve(root, ...relPath.split('/'));
  if (!abs.startsWith(root + path.sep))
    throw new CommandError('validation_error', 'Invalid attachment path', 'attachment.path');
  return abs;
}

/** True when the relative path is valid and the file exists. */
export function attachmentExists(relPath: string): boolean {
  try {
    return existsSync(resolveAttachment(relPath));
  } catch {
    return false;
  }
}

export function removeAttachment(relPath: string): void {
  try {
    const abs = resolveAttachment(relPath);
    rmSync(abs, { force: true });
    rmSync(abs.replace(/\.[a-z0-9]+$/, '.preview.jpg'), { force: true });
  } catch {
    /* ignore */
  }
}

const fmtMb = (n: number) => `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;

/**
 * Store in-memory bytes. Validates the type from the bytes (a file that claims a known media type but is
 * not one is rejected), the expected kind(s) and the size limit. Throws `CommandError('validation_error')`.
 */
export function saveAttachmentBytes(
  data: Uint8Array,
  opts: { originalName?: string; mime?: string; expect: AttachmentKind[]; now: Date },
): SavedAttachment {
  if (data.byteLength === 0) throw new CommandError('validation_error', 'The file is empty', 'data');
  const type = detectType(data.subarray(0, 64), opts.originalName, opts.mime);
  const declared = canonicalFormat(extensionOf(opts.originalName)) ?? canonicalFormat(opts.mime);
  if (declared && !type.sniffed)
    throw new CommandError(
      'validation_error',
      `This file says it is .${declared} but its contents are not a valid ${declared} file`,
      'data',
    );
  if (!opts.expect.includes(type.kind)) {
    const hint = opts.expect.includes('audio')
      ? ' Supported audio: m4a, mp3, wav, webm.'
      : opts.expect.includes('image')
        ? ' Supported images: png, jpg, heic.'
        : '';
    throw new CommandError(
      'validation_error',
      `Expected ${opts.expect.join(' or ')}, got ${type.kind === 'file' ? 'an unsupported file' : type.kind}.${hint}`,
      'data',
    );
  }
  const limit = DEFAULT_SIZE_LIMITS[type.kind];
  if (data.byteLength > limit)
    throw new CommandError(
      'validation_error',
      `File is ${fmtMb(data.byteLength)}; the limit for ${type.kind} is ${fmtMb(limit)}`,
      'data',
    );

  const now = opts.now;
  const yyyy = String(now.getUTCFullYear()).padStart(4, '0');
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const rel = `${yyyy}/${mm}/${newId(now.getTime())}.${type.ext}`;
  const abs = resolveAttachment(rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  const partial = `${abs}.partial`;
  try {
    writeFileSync(partial, data, { flag: 'wx' });
    renameSync(partial, abs);
  } catch (err) {
    rmSync(partial, { force: true });
    throw err;
  }
  const stamp = now.toISOString().slice(0, 16).replace('T', ' ');
  const label = type.kind === 'audio' ? 'Voice note' : type.kind === 'image' ? 'Image' : 'File';
  return {
    kind: type.kind,
    path: rel,
    mime: type.mime,
    size: data.byteLength,
    sha256: createHash('sha256').update(data).digest('hex'),
    originalName: sanitizeDisplayName(opts.originalName, `${label} ${stamp}.${type.ext}`),
  };
}

/** Size of a stored attachment (0 when missing). */
export function attachmentSize(relPath: string): number {
  try {
    return statSync(resolveAttachment(relPath)).size;
  } catch {
    return 0;
  }
}
