import { execFile } from 'node:child_process';

/**
 * HEIC strategy (decided, see README "HEIC"):
 *  - The original .heic is ALWAYS kept byte-for-byte (sha256 refers to it).
 *  - A sibling JPEG preview `<ulid>.preview.jpg` (longest side ≤ 2048 px) is
 *    generated with macOS `sips` (ships with every macOS, no native deps).
 *    Chromium cannot display HEIC and the vision APIs do not accept it, so the
 *    renderer and the vision step both use the preview.
 *  - Conversion failure is not a capture failure: the item is still created;
 *    the worker retries the preview before vision, and fails the item only if
 *    it still cannot produce one.
 */
export interface ImageConverter {
  toJpegPreview(srcAbsPath: string, destAbsPath: string, maxPx: number): Promise<void>;
}

type ExecFileFn = (
  file: string,
  args: string[],
  opts: { timeout: number },
  cb: (err: Error | null, stdout: string, stderr: string) => void,
) => unknown;

/** macOS `sips` converter. Arguments are passed as an array (no shell). */
export function createSipsConverter(
  opts: { sipsPath?: string; timeoutMs?: number; exec?: ExecFileFn } = {},
): ImageConverter {
  const sips = opts.sipsPath ?? '/usr/bin/sips';
  const timeout = opts.timeoutMs ?? 20_000;
  const run: ExecFileFn = opts.exec ?? (execFile as unknown as ExecFileFn);
  return {
    toJpegPreview(src, dest, maxPx) {
      return new Promise((resolve, reject) => {
        run(
          sips,
          [
            '-s',
            'format',
            'jpeg',
            '-s',
            'formatOptions',
            '80',
            '-Z',
            String(Math.max(16, Math.floor(maxPx))),
            src,
            '--out',
            dest,
          ],
          { timeout },
          (err, _stdout, stderr) => {
            if (err) reject(new Error(`sips failed: ${stderr?.toString().trim() || err.message}`));
            else resolve();
          },
        );
      });
    },
  };
}
