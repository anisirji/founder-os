import * as fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AttachmentStore } from '@core/capture/attachments/store.js';
import { CapReachedError, FatalError, NeedsKeyError, RetryableError } from '@core/capture/errors.js';
import { backoffMs, classifyError } from '@core/capture/processing/classify.js';
import {
  createInboxProcessor,
  type InboxItemView,
  type InboxPort,
  type ProcessorDeps,
} from '@core/capture/processing/worker.js';
import type { InboxStatus } from '@core/capture/types.js';
import { HEIC, JPG, M4A, PNG, TEXT, fakeUlid, fixedClock, tempDir } from './fixtures.js';

class FakeInbox implements InboxPort {
  items = new Map<string, InboxItemView & { error?: string | null }>();
  history: Array<[string, InboxStatus]> = [];
  async get(id: string) {
    const i = this.items.get(id);
    return i ? { ...i } : null;
  }
  async setStatus(id: string, status: InboxStatus, opts?: { error?: string | null }) {
    const i = this.items.get(id)!;
    i.status = status;
    if (opts && 'error' in opts) i.error = opts.error;
    this.history.push([id, status]);
  }
  async saveTranscript(id: string, text: string) {
    this.items.get(id)!.transcript = text;
  }
}

describe('inbox processing worker', () => {
  let userData: string;
  let store: AttachmentStore;
  let inbox: FakeInbox;
  let deps: ProcessorDeps;

  beforeEach(() => {
    userData = tempDir();
    store = new AttachmentStore({ paths: { userData }, clock: fixedClock(), newId: fakeUlid });
    inbox = new FakeInbox();
    deps = {
      inbox,
      store,
      transcribe: vi.fn(async () => ({ text: 'transcribed words' })),
      describeImage: vi.fn(async () => ({ text: 'screenshot text' })),
      extract: vi.fn(async () => ({ proposed: 2 })),
      backoff: { random: () => 0.5 },
    };
  });
  afterEach(() => fs.rmSync(userData, { recursive: true, force: true }));

  const job = (id: string, attempt = 1, auto = true) => ({ payload: { inboxItemId: id, auto }, attempt });

  it('text: new → processing → ready with extraction', async () => {
    inbox.items.set('t', { id: 't', kind: 'text', status: 'new', rawText: 'fix login' });
    const out = await createInboxProcessor(deps)(job('t'));
    expect(out).toEqual({ status: 'done', itemStatus: 'ready', extracted: true });
    expect(inbox.history).toEqual([
      ['t', 'processing'],
      ['t', 'ready'],
    ]);
    expect(deps.extract).toHaveBeenCalledWith({ itemId: 't', kind: 'text', text: 'fix login' });
  });

  it('audio: transcribes, saves the transcript, then extracts (note prepended)', async () => {
    const a = await store.save({ data: M4A });
    inbox.items.set('a', {
      id: 'a',
      kind: 'audio',
      status: 'new',
      attachmentPath: a.relPath,
      mime: a.mime,
      rawText: 'from the car',
    });
    const out = await createInboxProcessor(deps)(job('a'));
    expect(out.status).toBe('done');
    expect(deps.transcribe).toHaveBeenCalledWith({ itemId: 'a', absPath: a.absPath, mime: 'audio/mp4' });
    expect(inbox.items.get('a')!.transcript).toBe('transcribed words');
    expect(deps.extract).toHaveBeenCalledWith({
      itemId: 'a',
      kind: 'audio',
      text: 'from the car\n\ntranscribed words',
    });
  });

  it('audio without an OpenAI key → needs_key, no retry, original kept', async () => {
    const a = await store.save({ data: M4A });
    inbox.items.set('a', { id: 'a', kind: 'audio', status: 'new', attachmentPath: a.relPath });
    deps.transcribe = async () => {
      throw new NeedsKeyError('openai');
    };
    const out = await createInboxProcessor(deps)(job('a'));
    expect(out.status).toBe('needs_key');
    expect(inbox.items.get('a')).toMatchObject({
      status: 'needs_key',
      error: expect.stringContaining('OpenAI API key'),
    });
    expect(fs.existsSync(a.absPath)).toBe(true);
    expect(deps.extract).not.toHaveBeenCalled();
  });

  it('Retry after adding a key: manual job processes a needs_key item', async () => {
    inbox.items.set('a', { id: 'a', kind: 'text', status: 'needs_key', rawText: 'x' });
    expect((await createInboxProcessor(deps)(job('a', 1, true))).status).toBe('skipped');
    expect((await createInboxProcessor(deps)(job('a', 1, false))).status).toBe('done');
  });

  it('retryable errors reschedule with backoff, then fail after maxAttempts', async () => {
    inbox.items.set('t', { id: 't', kind: 'text', status: 'new', rawText: 'x' });
    deps.extract = async () => {
      throw Object.assign(new Error('rate limited'), { status: 429 });
    };
    deps.maxAttempts = 3;
    const run = createInboxProcessor(deps);
    const r1 = await run(job('t', 1));
    expect(r1).toEqual({ status: 'retry', delayMs: 15_000, error: 'rate limited', countsAttempt: true });
    expect(inbox.items.get('t')).toMatchObject({ status: 'processing', error: 'Will retry: rate limited' });
    expect((await run(job('t', 2))).status).toBe('retry');
    const r3 = await run(job('t', 3));
    expect(r3).toEqual({ status: 'failed', error: 'rate limited' });
    expect(inbox.items.get('t')).toMatchObject({
      status: 'failed',
      error: 'rate limited (gave up after 3 attempts)',
    });
  });

  it('honours retryAfterMs from RetryableError', async () => {
    inbox.items.set('t', { id: 't', kind: 'text', status: 'new', rawText: 'x' });
    deps.extract = async () => {
      throw new RetryableError('slow down', 42_000);
    };
    expect(await createInboxProcessor(deps)(job('t'))).toMatchObject({ status: 'retry', delayMs: 42_000 });
  });

  it('fatal errors fail immediately and keep the original', async () => {
    const img = await store.save({ data: PNG });
    inbox.items.set('i', { id: 'i', kind: 'image', status: 'new', attachmentPath: img.relPath });
    deps.describeImage = async () => {
      throw Object.assign(new Error('unsupported image'), { status: 400 });
    };
    const out = await createInboxProcessor(deps)(job('i'));
    expect(out).toEqual({ status: 'failed', error: 'unsupported image' });
    expect(inbox.items.get('i')!.status).toBe('failed');
    expect(fs.existsSync(img.absPath)).toBe(true);
  });

  it('cap reached during an auto job → back to new (deferred), not failed', async () => {
    inbox.items.set('t', { id: 't', kind: 'text', status: 'new', rawText: 'x' });
    deps.extract = async () => {
      throw new CapReachedError();
    };
    const out = await createInboxProcessor(deps)(job('t'));
    expect(out.status).toBe('deferred');
    expect(inbox.items.get('t')).toMatchObject({ status: 'new', error: expect.stringContaining('daily') });
  });

  it('offline → waits without consuming an attempt or touching status', async () => {
    inbox.items.set('t', { id: 't', kind: 'text', status: 'new', rawText: 'x' });
    deps.isOnline = () => false;
    const out = await createInboxProcessor(deps)(job('t'));
    expect(out).toMatchObject({ status: 'retry', countsAttempt: false });
    expect(inbox.history).toEqual([]);
  });

  it('resumes from a saved transcript (no second transcription charge)', async () => {
    const a = await store.save({ data: M4A });
    inbox.items.set('a', { id: 'a', kind: 'audio', status: 'processing', attachmentPath: a.relPath });
    let calls = 0;
    deps.extract = async () => {
      if (calls++ === 0) throw new RetryableError('net');
    };
    const run = createInboxProcessor(deps);
    expect((await run(job('a', 1))).status).toBe('retry');
    expect((await run(job('a', 2))).status).toBe('done');
    expect(deps.transcribe).toHaveBeenCalledTimes(1);
  });

  it('HEIC uses the JPEG preview for vision (generated on demand)', async () => {
    const s = new AttachmentStore({
      paths: { userData },
      clock: fixedClock(),
      newId: fakeUlid,
      imageConverter: { toJpegPreview: async (_s, d) => fs.writeFileSync(d, JPG) },
    });
    const noPreview = new AttachmentStore({ paths: { userData }, clock: fixedClock(), newId: fakeUlid });
    const h = await noPreview.save({ data: HEIC });
    expect(h.previewRelPath).toBeUndefined();
    inbox.items.set('h', { id: 'h', kind: 'image', status: 'new', attachmentPath: h.relPath });
    const out = await createInboxProcessor({ ...deps, store: s })(job('h'));
    expect(out.status).toBe('done');
    expect(deps.describeImage).toHaveBeenCalledWith(
      expect.objectContaining({ mime: 'image/jpeg', absPath: expect.stringMatching(/\.preview\.jpg$/) }),
    );
  });

  it('HEIC with no converter → failed (fatal) with a clear message', async () => {
    const h = await store.save({ data: HEIC });
    inbox.items.set('h', { id: 'h', kind: 'image', status: 'new', attachmentPath: h.relPath });
    const out = await createInboxProcessor(deps)(job('h'));
    expect(out).toMatchObject({ status: 'failed', error: expect.stringContaining('HEIC') });
  });

  it('generic files: text-like files are read; others become ready without extraction', async () => {
    const md = await store.save({ data: TEXT, originalName: 'notes.md' });
    const pdf = await store.save({
      data: new Uint8Array([0x25, 0x50, 0x44, 0x46, 1, 2, 3]),
      originalName: 'cv.pdf',
    });
    inbox.items.set('m', { id: 'm', kind: 'file', status: 'new', attachmentPath: md.relPath });
    inbox.items.set('p', { id: 'p', kind: 'file', status: 'new', attachmentPath: pdf.relPath });
    const run = createInboxProcessor(deps);
    expect(await run(job('m'))).toMatchObject({ status: 'done', extracted: true });
    expect(inbox.items.get('m')!.transcript).toContain('Call recruiter');
    expect(await run(job('p'))).toMatchObject({ status: 'done', extracted: false });
    expect(inbox.items.get('p')).toMatchObject({
      status: 'ready',
      error: expect.stringContaining('No text'),
    });
  });

  it('skips missing / done items and auto jobs for finished items', async () => {
    const run = createInboxProcessor(deps);
    expect((await run(job('missing'))).status).toBe('skipped');
    inbox.items.set('d', { id: 'd', kind: 'text', status: 'done', rawText: 'x' });
    expect((await run(job('d', 1, false))).status).toBe('skipped');
    inbox.items.set('r', { id: 'r', kind: 'text', status: 'ready', rawText: 'x' });
    expect((await run(job('r', 1, true))).status).toBe('skipped');
    expect((await run(job('r', 1, false))).status).toBe('done'); // manual reprocess
  });
});

describe('classifyError / backoff', () => {
  it('classifies typed errors, HTTP statuses and network codes', () => {
    expect(classifyError(new NeedsKeyError('openai'))).toBe('needs_key');
    expect(classifyError(new CapReachedError())).toBe('cap');
    expect(classifyError(new FatalError('x'))).toBe('fatal');
    expect(classifyError(new RetryableError('x'))).toBe('retryable');
    expect(classifyError({ status: 401 })).toBe('needs_key');
    expect(classifyError({ status: 429 })).toBe('retryable');
    expect(classifyError({ status: 503 })).toBe('retryable');
    expect(classifyError({ status: 413 })).toBe('fatal');
    expect(classifyError({ code: 'ENOTFOUND' })).toBe('retryable');
    expect(
      classifyError(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })),
    ).toBe('retryable');
    expect(classifyError({ retryable: false })).toBe('fatal');
    expect(classifyError(new Error('mystery'))).toBe('retryable');
  });

  it('backs off exponentially with jitter and a cap', () => {
    const mid = { random: () => 0.5 };
    expect(backoffMs(1, mid)).toBe(15_000);
    expect(backoffMs(2, mid)).toBe(30_000);
    expect(backoffMs(20, mid)).toBe(15 * 60_000);
    expect(backoffMs(1, { random: () => 0 })).toBe(12_000);
    expect(backoffMs(1, { random: () => 1 })).toBe(18_000);
  });
});
