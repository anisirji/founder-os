import * as fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AttachmentStore } from '@core/capture/attachments/store.js';
import { CaptureService } from '@core/capture/capture/service.js';
import { CaptureError } from '@core/capture/errors.js';
import { JOB_TYPE_PROCESS_INBOX } from '@core/capture/types.js';
import { M4A, PNG, TEXT, fakeBus, fakeUlid, fixedClock, tempDir, type FakeBus } from './fixtures.js';

describe('CaptureService', () => {
  let userData: string;
  let store: AttachmentStore;
  let bus: FakeBus;
  let auto: boolean;
  let svc: CaptureService;

  beforeEach(() => {
    userData = tempDir();
    store = new AttachmentStore({ paths: { userData }, clock: fixedClock(), newId: fakeUlid });
    bus = fakeBus();
    auto = true;
    svc = new CaptureService({
      store,
      runCommand: bus.runCommand,
      enqueueJob: bus.enqueueJob,
      canAuto: () => auto,
    });
  });
  afterEach(() => fs.rmSync(userData, { recursive: true, force: true }));

  it('captureText → capture_text and auto-enqueues processing', async () => {
    const r = await svc.captureText({ text: '  fix login\r\n90m  ', source: 'quick_capture' });
    expect(bus.calls).toEqual([
      { name: 'capture_text', input: { text: 'fix login\n90m', source: 'quick_capture' } },
    ]);
    expect(r).toEqual({ itemId: 'item_1', kind: 'text', autoQueued: true });
    expect(bus.jobs).toEqual([
      { type: JOB_TYPE_PROCESS_INBOX, payload: { inboxItemId: 'item_1', auto: true } },
    ]);
  });

  it('does not enqueue when auto-processing is not allowed (cap reached / disabled)', async () => {
    auto = false;
    const r = await svc.captureText({ text: 'hello', source: 'inbox' });
    expect(r.autoQueued).toBe(false);
    expect(bus.jobs).toEqual([]);
  });

  it('treats a throwing canAuto as "not allowed" and enqueue failures as non-fatal', async () => {
    const s1 = new CaptureService({
      store,
      runCommand: bus.runCommand,
      enqueueJob: bus.enqueueJob,
      canAuto: () => {
        throw new Error('x');
      },
    });
    expect((await s1.captureText({ text: 'a', source: 'inbox' })).autoQueued).toBe(false);
    const s2 = new CaptureService({
      store,
      runCommand: bus.runCommand,
      enqueueJob: async () => {
        throw new Error('db busy');
      },
      canAuto: () => true,
    });
    expect((await s2.captureText({ text: 'b', source: 'inbox' })).autoQueued).toBe(false);
  });

  it('rejects empty or huge text', async () => {
    await expect(svc.captureText({ text: '   ', source: 'inbox' })).rejects.toMatchObject({ code: 'empty' });
    const small = new CaptureService({
      store,
      runCommand: bus.runCommand,
      enqueueJob: bus.enqueueJob,
      canAuto: () => true,
      maxTextLength: 5,
    });
    await expect(small.captureText({ text: '123456', source: 'inbox' })).rejects.toMatchObject({
      code: 'too_large',
    });
    expect(bus.calls).toEqual([]);
  });

  it('captureAudio stores the file and sends attachment metadata', async () => {
    const r = await svc.captureAudio({
      data: M4A,
      originalName: 'memo.m4a',
      durationMs: 4200.4,
      source: 'inbox',
      text: ' context ',
    });
    expect(r.kind).toBe('audio');
    const call = bus.calls[0]!;
    expect(call.name).toBe('capture_audio');
    expect(call.input).toMatchObject({
      source: 'inbox',
      text: 'context',
      duration_ms: 4200,
      attachment: {
        path: r.attachment!.relPath,
        mime: 'audio/mp4',
        size: M4A.byteLength,
        sha256: r.attachment!.sha256,
        original_name: 'memo.m4a',
      },
    });
    expect(fs.existsSync(r.attachment!.absPath)).toBe(true);
  });

  it('captureImage refuses non-images', async () => {
    await expect(svc.captureImage({ data: M4A, source: 'paste' })).rejects.toBeInstanceOf(CaptureError);
    expect(bus.calls).toEqual([]);
  });

  it('captureFile routes images/audio to their commands and others to capture_file', async () => {
    await svc.captureFile({ data: PNG, originalName: 'a.png', source: 'drop' });
    await svc.captureFile({ data: TEXT, originalName: 'notes.md', source: 'drop' });
    expect(bus.calls.map((c) => c.name)).toEqual(['capture_image', 'capture_file']);
  });

  it('removes the stored attachment when the command fails (no orphans)', async () => {
    bus.failNext = { code: 'validation', message: 'bad' };
    await expect(svc.captureImage({ data: PNG, source: 'paste' })).rejects.toMatchObject({
      code: 'command_failed',
    });
    const root = `${userData}/attachments`;
    const left = fs.readdirSync(root, { recursive: true }).filter((f) => String(f).endsWith('.png'));
    expect(left).toEqual([]);
    expect(bus.jobs).toEqual([]);
  });

  it('requestProcessing always enqueues a manual job', async () => {
    auto = false;
    await svc.requestProcessing('item_9');
    expect(bus.jobs).toEqual([
      { type: JOB_TYPE_PROCESS_INBOX, payload: { inboxItemId: 'item_9', auto: false } },
    ]);
  });
});
