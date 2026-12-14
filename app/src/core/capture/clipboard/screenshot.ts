import { fileURLToPath } from 'node:url';
import { CaptureError } from '../errors.js';
import type { CaptureResult, CaptureService } from '../capture/service.js';
import { silentLogger, systemClock, type Clock, type Logger } from '../types.js';

/**
 * Clipboard port. Electron 45's main-process clipboard is the async,
 * W3C-style API (clipboard.read() → ClipboardItem[]); the adapter in
 * electron/adapters.ts maps it onto this.
 */
export interface ClipboardLike {
  /** Image bytes currently on the clipboard (prefer PNG), or null. */
  readImage(): Promise<{ data: Uint8Array; mime: string } | null>;
  /** file:// URL of a file copied in Finder, or null. */
  readFileUrl(): Promise<string | null>;
}

export type PasteOutcome =
  { ok: true; result: CaptureResult } | { ok: false; reason: 'no_image' | 'error'; message: string };

export interface PasteScreenshotDeps {
  clipboard: ClipboardLike;
  capture: Pick<CaptureService, 'captureImage'>;
  clock?: Clock;
  logger?: Logger;
  /** Feedback (e.g. a plain Notification): "Screenshot added to Inbox". */
  notify?: (title: string, body: string) => void;
}

/**
 * ⌥⌘V handler. Order:
 *  1. Bitmap on the clipboard (⌃⇧⌘4 screenshots, "Copy image") → PNG.
 *  2. A copied image file in Finder (public.file-url) → that file (keeps HEIC/JPEG originals).
 * Anything else → "No image on the clipboard".
 */
export async function pasteScreenshotToInbox(deps: PasteScreenshotDeps): Promise<PasteOutcome> {
  const logger = deps.logger ?? silentLogger;
  const clock = deps.clock ?? systemClock;
  try {
    // A Finder copy also carries the file's icon as an image, so the file wins.
    const filePath = toPath(await deps.clipboard.readFileUrl());
    const img = filePath ? null : await deps.clipboard.readImage();
    let result: CaptureResult;
    if (filePath) {
      result = await deps.capture.captureImage({ sourcePath: filePath, source: 'hotkey_screenshot' });
    } else if (img && img.data.byteLength > 0) {
      const ext = img.mime === 'image/jpeg' ? 'jpg' : img.mime === 'image/heic' ? 'heic' : 'png';
      result = await deps.capture.captureImage({
        data: img.data,
        originalName: `Screenshot ${stamp(clock.now())}.${ext}`,
        declaredMime: img.mime,
        source: 'hotkey_screenshot',
      });
    } else {
      const message = 'No image on the clipboard. Take a screenshot with ⌃⇧⌘4, then press ⌥⌘V.';
      deps.notify?.('Nothing to paste', message);
      return { ok: false, reason: 'no_image', message };
    }
    deps.notify?.(
      'Added to Inbox',
      result.autoQueued ? 'Screenshot saved — reading it now.' : 'Screenshot saved.',
    );
    return { ok: true, result };
  } catch (err) {
    const message = err instanceof CaptureError ? err.message : 'Could not save the screenshot.';
    logger.warn('paste screenshot failed', { error: String(err) });
    deps.notify?.('Screenshot not added', message);
    return { ok: false, reason: 'error', message };
  }
}

function toPath(url: string | null): string | undefined {
  const raw = (url ?? '').trim();
  if (!raw.startsWith('file://')) return undefined;
  try {
    return fileURLToPath(raw);
  } catch {
    return undefined;
  }
}

function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`;
}
