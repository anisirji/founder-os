/** Shared input for import commands: a file path, JSON text or raw bytes (ZIP or JSON) from the renderer. */
import { readFileSync, existsSync, statSync } from 'node:fs';
import { basename, dirname, join, normalize, isAbsolute } from 'node:path';
import { z } from 'zod';
import { bytes } from '../bus/zod';
import { CommandError } from '../bus/types';
import type { ImportSource } from './importer';

export const importSourceInput = z.object({
  /** Absolute path of a .anios.json or .zip file (main reads it). */
  path: z.string().min(1).optional(),
  /** JSON text. */
  text: z.string().min(1).optional(),
  /** Raw file bytes (ZIP bundle or JSON). */
  bytes: bytes().optional(),
  fileName: z.string().max(255).optional(),
});

export type ImportSourceInput = z.output<typeof importSourceInput>;

const MAX_FILE_BYTES = 200 * 1024 * 1024;

export function toImportSource(input: ImportSourceInput): ImportSource {
  if (input.path) {
    if (!isAbsolute(input.path)) throw new CommandError('validation_error', 'Use an absolute path', 'path');
    if (!existsSync(input.path)) throw new CommandError('not_found', `File not found: ${input.path}`, 'path');
    if (statSync(input.path).size > MAX_FILE_BYTES)
      throw new CommandError('validation_error', 'File is larger than 200 MB', 'path');
    const dir = dirname(input.path);
    return {
      data: new Uint8Array(readFileSync(input.path)),
      fileName: input.fileName ?? basename(input.path),
      readFile(rel) {
        const p = normalize(join(dir, rel));
        if (!p.startsWith(dir) || !existsSync(p)) return undefined;
        return new Uint8Array(readFileSync(p));
      },
    };
  }
  if (input.bytes) return { data: input.bytes, fileName: input.fileName };
  if (input.text) return { data: input.text, fileName: input.fileName };
  throw new CommandError('validation_error', 'Pass a path, text or bytes', 'path');
}
