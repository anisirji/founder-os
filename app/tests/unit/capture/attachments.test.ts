import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AttachmentStore, MiB } from '@core/capture/attachments/store.js';
import { createSipsConverter, type ImageConverter } from '@core/capture/attachments/heic.js';
import {
  detectType,
  sanitizeDisplayName,
  safeGenericExtension,
  sniffFormat,
} from '@core/capture/attachments/fileTypes.js';
import { CaptureError } from '@core/capture/errors.js';
import {
  HEIC,
  JPG,
  M4A,
  MP3,
  MP4_ISOM,
  PNG,
  TEXT,
  WAV,
  WEBM,
  fakeUlid,
  fixedClock,
  tempDir,
} from './fixtures.js';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

describe('file type sniffing', () => {
  it('recognises the supported formats from bytes', () => {
    expect(sniffFormat(PNG)).toBe('png');
    expect(sniffFormat(JPG)).toBe('jpg');
    expect(sniffFormat(HEIC)).toBe('heic');
    expect(sniffFormat(M4A)).toBe('m4a');
    expect(sniffFormat(WAV)).toBe('wav');
    expect(sniffFormat(MP3)).toBe('mp3');
    expect(sniffFormat(WEBM)).toBe('webm');
    expect(sniffFormat(TEXT)).toBeUndefined();
  });

  it('treats generic ISO-BMFF as m4a only when the caller says m4a', () => {
    expect(sniffFormat(MP4_ISOM)).toBeUndefined();
    expect(sniffFormat(MP4_ISOM, 'm4a')).toBe('m4a');
  });

  it('uses bytes over the declared name (renamed png stays png)', () => {
    expect(detectType(PNG, 'photo.jpg')).toMatchObject({ kind: 'image', ext: 'png', mime: 'image/png' });
    expect(detectType(WEBM, undefined, 'audio/webm;codecs=opus')).toMatchObject({
      kind: 'audio',
      ext: 'webm',
    });
    expect(detectType(TEXT, 'notes.md')).toMatchObject({ kind: 'file', ext: 'md', sniffed: false });
  });

  it('never keeps risky or odd generic extensions', () => {
    expect(safeGenericExtension('run.command')).toBe('bin');
    expect(safeGenericExtension('x.app')).toBe('bin');
    expect(safeGenericExtension('page.HTML')).toBe('bin');
    expect(safeGenericExtension('weird.ex t')).toBe('bin');
    expect(safeGenericExtension('noext')).toBe('bin');
    expect(safeGenericExtension('.bashrc')).toBe('bin');
    expect(safeGenericExtension('Report.PDF')).toBe('pdf');
  });

  it('sanitises display names', () => {
    expect(sanitizeDisplayName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeDisplayName('C:\\Users\\x\\evil.png')).toBe('evil.png');
    expect(sanitizeDisplayName('a\u202Egnp.exe')).toBe('agnp.exe');
    expect(sanitizeDisplayName('...hidden')).toBe('hidden');
    expect(sanitizeDisplayName('  ')).toBe('Untitled');
    expect(sanitizeDisplayName('x'.repeat(300) + '.png').length).toBeLessThanOrEqual(181);
  });
});

describe('AttachmentStore', () => {
  let userData: string;
  let store: AttachmentStore;
  const clock = fixedClock('2026-12-14T10:30:00.000Z');

  beforeEach(() => {
    userData = tempDir();
    store = new AttachmentStore({ paths: { userData }, clock, newId: fakeUlid });
  });
  afterEach(() => fs.rmSync(userData, { recursive: true, force: true }));

  it('saves bytes under attachments/YYYY/MM/<ulid>.<ext> with sha256', async () => {
    const rec = await store.save({ data: PNG, originalName: 'Screen Shot.png' });
    expect(rec.relPath).toMatch(/^2026\/12\/01JF8Z\d{20}\.png$/);
    expect(rec.absPath).toBe(path.join(userData, 'attachments', ...rec.relPath.split('/')));
    expect(fs.readFileSync(rec.absPath)).toEqual(Buffer.from(PNG));
    expect(rec.sha256).toBe(sha(PNG));
    expect(rec).toMatchObject({
      kind: 'image',
      mime: 'image/png',
      size: PNG.byteLength,
      originalName: 'Screen Shot.png',
    });
    expect(fs.readdirSync(path.dirname(rec.absPath)).some((f) => f.endsWith('.partial'))).toBe(false);
  });

  it('copies from a source path (original untouched) and hashes while streaming', async () => {
    const src = path.join(userData, 'memo.m4a');
    fs.writeFileSync(src, M4A);
    const rec = await store.save({ sourcePath: src, expectKind: 'audio' });
    expect(rec).toMatchObject({ kind: 'audio', ext: 'm4a', originalName: 'memo.m4a', sha256: sha(M4A) });
    expect(fs.existsSync(src)).toBe(true);
  });

  it('accepts all supported audio and image formats', async () => {
    for (const [bytes, ext] of [
      [M4A, 'm4a'],
      [MP3, 'mp3'],
      [WAV, 'wav'],
      [WEBM, 'webm'],
    ] as const) {
      expect((await store.save({ data: bytes, expectKind: 'audio' })).ext).toBe(ext);
    }
    for (const [bytes, ext] of [
      [PNG, 'png'],
      [JPG, 'jpg'],
      [HEIC, 'heic'],
    ] as const) {
      expect((await store.save({ data: bytes, expectKind: 'image' })).ext).toBe(ext);
    }
  });

  it('rejects wrong kinds, mismatches, empty and oversized input', async () => {
    await expect(store.save({ data: PNG, expectKind: 'audio' })).rejects.toMatchObject({
      code: 'unsupported_type',
    });
    await expect(store.save({ data: TEXT, originalName: 'fake.png' })).rejects.toMatchObject({
      code: 'type_mismatch',
    });
    await expect(store.save({ data: new Uint8Array(0) })).rejects.toMatchObject({ code: 'empty' });
    const small = new AttachmentStore({
      paths: { userData },
      clock,
      newId: fakeUlid,
      limits: { image: 100 },
    });
    await expect(small.save({ data: PNG })).rejects.toMatchObject({ code: 'too_large' });
    expect(small.limitFor('audio')).toBe(200 * MiB);
    // nothing left behind
    const root = path.join(userData, 'attachments');
    const files = fs.existsSync(root)
      ? fs.readdirSync(root, { recursive: true }).filter((f) => String(f).includes('.'))
      : [];
    expect(files).toEqual([]);
  });

  it('stores generic files with a safe extension and keeps the name as metadata', async () => {
    const rec = await store.save({ data: TEXT, originalName: '../../evil.command' });
    expect(rec.kind).toBe('file');
    expect(rec.ext).toBe('bin');
    expect(rec.originalName).toBe('evil.command');
    expect(rec.relPath.endsWith('.bin')).toBe(true);
  });

  it('rejects relative, missing, non-file and in-store source paths', async () => {
    await expect(store.save({ sourcePath: 'relative/x.png' })).rejects.toMatchObject({ code: 'bad_path' });
    await expect(store.save({ sourcePath: path.join(userData, 'nope.png') })).rejects.toMatchObject({
      code: 'not_a_file',
    });
    await expect(store.save({ sourcePath: userData })).rejects.toMatchObject({ code: 'not_a_file' });
    const rec = await store.save({ data: PNG });
    await expect(store.save({ sourcePath: rec.absPath })).rejects.toMatchObject({ code: 'bad_path' });
    // a symlink pointing into the store is resolved and rejected too
    const link = path.join(userData, 'link.png');
    fs.symlinkSync(rec.absPath, link);
    await expect(store.save({ sourcePath: link })).rejects.toMatchObject({ code: 'bad_path' });
    await expect(store.save({ data: PNG, sourcePath: link })).rejects.toBeInstanceOf(CaptureError);
  });

  it('resolve() blocks path traversal and anything not shaped like a stored path', () => {
    const ok = '2026/12/01JF8Z00000000000000000001.png';
    expect(store.resolve(ok)).toBe(
      path.join(userData, 'attachments', '2026', '12', '01JF8Z00000000000000000001.png'),
    );
    for (const bad of [
      '../secrets.png',
      '2026/12/../../../etc/passwd',
      '/etc/passwd',
      '2026/12/01JF8Z00000000000000000001.png\0',
      '2026\\12\\01JF8Z00000000000000000001.png',
      '2026/12/evil.png',
      '2026/12/01JF8Z00000000000000000001.PNG',
      '',
    ]) {
      expect(() => store.resolve(bad), bad).toThrow(CaptureError);
    }
  });

  it('HEIC: keeps the original and writes a JPEG preview via the converter', async () => {
    const converter: ImageConverter = {
      toJpegPreview: vi.fn(async (_src: string, dest: string) => {
        fs.writeFileSync(dest, JPG);
      }),
    };
    const s = new AttachmentStore({ paths: { userData }, clock, newId: fakeUlid, imageConverter: converter });
    const rec = await s.save({ data: HEIC, originalName: 'IMG_0001.HEIC' });
    expect(rec.ext).toBe('heic');
    expect(fs.readFileSync(rec.absPath)).toEqual(Buffer.from(HEIC));
    expect(rec.previewRelPath).toBe(rec.relPath.replace('.heic', '.preview.jpg'));
    expect(fs.existsSync(s.resolve(rec.previewRelPath!))).toBe(true);
    // idempotent
    expect(await s.ensurePreview(rec.relPath)).toBe(rec.previewRelPath);
    expect(converter.toJpegPreview).toHaveBeenCalledTimes(1);
    await s.remove(rec.relPath);
    expect(fs.existsSync(rec.absPath)).toBe(false);
    expect(fs.existsSync(s.resolve(rec.previewRelPath!))).toBe(false);
  });

  it('HEIC: converter failure still saves the original without a preview', async () => {
    const s = new AttachmentStore({
      paths: { userData },
      clock,
      newId: fakeUlid,
      imageConverter: { toJpegPreview: async () => Promise.reject(new Error('boom')) },
    });
    const rec = await s.save({ data: HEIC });
    expect(rec.previewRelPath).toBeUndefined();
    expect(fs.existsSync(rec.absPath)).toBe(true);
  });

  it('sips converter passes arguments without a shell', async () => {
    const exec = vi.fn(
      (_f: string, _a: string[], _o: unknown, cb: (e: Error | null, so: string, se: string) => void) =>
        cb(null, '', ''),
    );
    await createSipsConverter({ exec }).toJpegPreview('/a b/in.heic', '/a b/out.jpg', 2048);
    expect(exec.mock.calls[0]![0]).toBe('/usr/bin/sips');
    expect(exec.mock.calls[0]![1]).toEqual([
      '-s',
      'format',
      'jpeg',
      '-s',
      'formatOptions',
      '80',
      '-Z',
      '2048',
      '/a b/in.heic',
      '--out',
      '/a b/out.jpg',
    ]);
  });

  it('sha256Of matches the stored hash', async () => {
    const rec = await store.save({ data: WAV });
    expect(await store.sha256Of(rec.relPath)).toBe(rec.sha256);
  });
});
