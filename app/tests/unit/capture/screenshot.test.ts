import { describe, expect, it, vi } from 'vitest';
import { pasteScreenshotToInbox, type ClipboardLike } from '@core/capture/clipboard/screenshot.js';
import { CaptureError } from '@core/capture/errors.js';
import { PNG, fixedClock } from './fixtures.js';

const ok = { itemId: 'i1', kind: 'image' as const, autoQueued: true };

function clip(img: { data: Uint8Array; mime: string } | null, fileUrl: string | null = null): ClipboardLike {
  return { readImage: vi.fn(async () => img), readFileUrl: vi.fn(async () => fileUrl) };
}

describe('⌥⌘V paste screenshot', () => {
  it('captures a clipboard bitmap as PNG', async () => {
    const captureImage = vi.fn(async () => ok);
    const notify = vi.fn();
    const r = await pasteScreenshotToInbox({
      clipboard: clip({ data: PNG, mime: 'image/png' }),
      capture: { captureImage },
      clock: fixedClock(),
      notify,
    });
    expect(r).toEqual({ ok: true, result: ok });
    expect(captureImage).toHaveBeenCalledWith(
      expect.objectContaining({ data: PNG, declaredMime: 'image/png', source: 'hotkey_screenshot' }),
    );
    expect(notify).toHaveBeenCalledWith('Added to Inbox', expect.stringContaining('reading it now'));
  });

  it('prefers a Finder-copied file over its icon bitmap', async () => {
    const captureImage = vi.fn(async () => ok);
    const cb = clip({ data: PNG, mime: 'image/png' }, 'file:///Users/alex/Desktop/IMG%200001.HEIC');
    await pasteScreenshotToInbox({ clipboard: cb, capture: { captureImage } });
    expect(captureImage).toHaveBeenCalledWith({
      sourcePath: '/Users/alex/Desktop/IMG 0001.HEIC',
      source: 'hotkey_screenshot',
    });
    expect(cb.readImage).not.toHaveBeenCalled();
  });

  it('nothing on the clipboard → friendly message', async () => {
    const notify = vi.fn();
    const r = await pasteScreenshotToInbox({
      clipboard: clip(null),
      capture: { captureImage: vi.fn() },
      notify,
    });
    expect(r).toMatchObject({ ok: false, reason: 'no_image' });
    expect(notify).toHaveBeenCalledWith('Nothing to paste', expect.any(String));
  });

  it('capture errors are reported, not thrown', async () => {
    const captureImage = vi.fn(async () => {
      throw new CaptureError('unsupported_type', 'Expected image');
    });
    const r = await pasteScreenshotToInbox({
      clipboard: clip(null, 'file:///tmp/a.zip'),
      capture: { captureImage },
    });
    expect(r).toEqual({ ok: false, reason: 'error', message: 'Expected image' });
  });
});
