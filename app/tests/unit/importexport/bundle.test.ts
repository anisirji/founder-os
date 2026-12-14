/* eslint-disable @typescript-eslint/no-explicit-any */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { importAnios, isZip, prepareImport, readBundle, sha256Hex, writeBundle } from '@core/importexport';
import { createFakeApp } from './helpers/fakeApp';

const audio = strToU8('fake m4a bytes '.repeat(100));
const manifest = (sha = sha256Hex(audio)) => ({
  schema_version: '1.0',
  import_id: 'bundle-test-0001',
  timezone: 'Asia/Kolkata',
  source: { kind: 'script' },
  operations: [
    { op: 'capture_text', data: { text: 'Voice dump about Client work onboarding', attachment_ref: 'a1' } },
    { op: 'create_task', data: { title: 'Plain task' } },
  ],
  attachments: [
    { ref: 'a1', path: 'audio/dump.m4a', sha256: sha, size: audio.length, media_type: 'audio/mp4' },
  ],
});

let dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(path.join(tmpdir(), 'anios-att-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

describe('ZIP bundles', () => {
  it('writes and reads a bundle', () => {
    const zip = writeBundle(manifest(), { 'audio/dump.m4a': audio });
    expect(isZip(zip)).toBe(true);
    const b = readBundle(zip);
    expect(JSON.parse(b.manifestText).import_id).toBe('bundle-test-0001');
    expect([...b.files.keys()]).toEqual(['audio/dump.m4a']);
  });

  it('imports attachments after verifying sha256', () => {
    const dir = tmp();
    const app = createFakeApp({ attachmentsDir: dir });
    const r = importAnios(
      { data: writeBundle(manifest(), { 'audio/dump.m4a': audio }), fileName: 'dump.zip' },
      app.deps,
    );
    expect(r.status).toBe('applied');
    const item = app.db.prepare('SELECT * FROM inbox_items').get() as any;
    expect(item.kind).toBe('audio');
    expect(readFileSync(item.attachment_path)).toEqual(Buffer.from(audio));
    const input = app.calls.find((c) => c.name === 'capture_text')!.input as any;
    expect(input.attachment).toMatchObject({
      sha256: sha256Hex(audio),
      size: audio.length,
      original_name: 'dump.m4a',
      kind: 'audio',
    });
  });

  it('rejects a sha256 mismatch with a precise path', () => {
    const app = createFakeApp({ attachmentsDir: tmp() });
    const r = prepareImport(
      { data: writeBundle(manifest('0'.repeat(64)), { 'audio/dump.m4a': audio }) },
      app.deps,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors[0]).toMatchObject({ path: 'attachments[0].sha256', code: 'sha256_mismatch' });
    expect(app.calls).toHaveLength(0);
  });

  it('rejects a missing attachment and a missing manifest', () => {
    const app = createFakeApp({ attachmentsDir: tmp() });
    const r = prepareImport({ data: writeBundle(manifest(), {}) }, app.deps);
    expect(!r.ok && r.errors[0]).toMatchObject({ path: 'attachments[0].path', code: 'missing_attachment' });
    const noManifest = zipSync({ 'readme.txt': strToU8('hi') });
    const r2 = prepareImport({ data: noManifest }, app.deps);
    expect(!r2.ok && r2.errors[0]).toMatchObject({ code: 'missing_manifest' });
  });

  it('accepts a Finder-style bundle with one top-level folder', () => {
    const app = createFakeApp({ attachmentsDir: tmp() });
    const zip = zipSync({
      'plan/manifest.anios.json': strToU8(JSON.stringify(manifest())),
      'plan/audio/dump.m4a': audio,
    });
    expect(importAnios({ data: zip }, app.deps).status).toBe('applied');
  });

  it('plain JSON can read attachments next to the file via readFile', () => {
    const app = createFakeApp({ attachmentsDir: tmp() });
    const r = importAnios(
      { data: JSON.stringify(manifest()), readFile: (p) => (p === 'audio/dump.m4a' ? audio : undefined) },
      app.deps,
    );
    expect(r.status).toBe('applied');
  });

  it('removes stored attachment files when the import rolls back', () => {
    const dir = tmp();
    const app = createFakeApp({
      attachmentsDir: dir,
      failOn: (n) => (n === 'create_task' ? 'nope' : undefined),
    });
    const r = importAnios({ data: writeBundle(manifest(), { 'audio/dump.m4a': audio }) }, app.deps);
    expect(r.status).toBe('failed');
    expect(app.storedFiles).toHaveLength(1);
    expect(existsSync(app.storedFiles[0]!)).toBe(false);
    expect(app.counts().inbox_items).toBe(0);
    expect(readdirSync(path.join(dir, '2026/12'))).toEqual([]);
  });
});
