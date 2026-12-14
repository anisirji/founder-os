import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { searchFts } from '@core/db/fts';
import { aiUsage, changeLog, inboxItems, jobs } from '@core/db/schema';
import { newId } from '@core/db/ids';
import { expectOk } from '../../helpers/db';
import { JPG, M4A, PNG, TEXT, WEBM } from '../capture/fixtures';
import { inboxEnv, type InboxEnv } from './helpers';

let env: InboxEnv;
beforeEach(() => {
  env = inboxEnv();
});
afterEach(() => env.cleanup());

const listJobs = () => env.db.select().from(jobs).all();
const allFiles = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((d) => d.isFile())
        .map((d) => join(d.parentPath, d.name))
    : [];

describe('capture_text', () => {
  it('creates a new inbox item instantly, indexes it and auto-queues processing', async () => {
    const out = expectOk(await env.bus.run('capture_text', { text: '  Call recruiter tomorrow  ' }));
    expect(out).toMatchObject({ kind: 'text', status: 'new', autoQueued: true });
    const row = env.db.select().from(inboxItems).where(eq(inboxItems.id, out.id)).get()!;
    expect(row).toMatchObject({ rawText: 'Call recruiter tomorrow', status: 'new', source: 'ui' });
    expect(listJobs()).toEqual([
      expect.objectContaining({
        type: 'inbox.process',
        status: 'queued',
        payload: { inboxItemId: out.id, auto: true },
      }),
    ]);
    expect(searchFts(env.db, 'recruiter').map((h) => h.refId)).toContain(out.id);
  });

  it('maps sources and actors onto the inbox source column', async () => {
    const a = expectOk(await env.bus.run('capture_text', { text: 'x', source: 'quick_capture' }));
    const b = expectOk(await env.bus.runRaw('capture_text', { text: 'y' }, { actor: 'mcp' })) as {
      id: string;
    };
    const src = (id: string) => env.db.select().from(inboxItems).where(eq(inboxItems.id, id)).get()!.source;
    expect(src(a.id)).toBe('hotkey');
    expect(src(b.id)).toBe('mcp');
  });

  it('rejects empty text and creates nothing', async () => {
    const res = await env.bus.run('capture_text', { text: '   ' });
    expect(res.ok ? null : res.error).toMatchObject({ code: 'validation_error', field: 'text' });
    expect(env.db.select().from(inboxItems).all()).toHaveLength(0);
    expect(listJobs()).toHaveLength(0);
  });

  it('does not auto-queue when auto-processing is off or the daily cap is reached', async () => {
    expectOk(await env.bus.run('set_preference', { key: 'inbox.auto_process', value: false }));
    expect(expectOk(await env.bus.run('capture_text', { text: 'a' })).autoQueued).toBe(false);
    expectOk(await env.bus.run('set_preference', { key: 'inbox.auto_process', value: true }));
    expectOk(await env.bus.run('set_preference', { key: 'ai.daily_auto_cap', value: 1 }));
    const ts = env.clock.now.toISOString();
    env.db
      .insert(aiUsage)
      .values({
        id: newId(),
        createdAt: ts,
        updatedAt: ts,
        at: ts,
        purpose: 'inbox_extraction',
        mode: 'auto',
        requestId: 'r1',
        model: 'm',
      })
      .run();
    expect(expectOk(await env.bus.run('capture_text', { text: 'b' })).autoQueued).toBe(false);
    expect(listJobs()).toHaveLength(0);
  });

  it('is undoable as one batch', async () => {
    const out = expectOk(await env.bus.run('capture_text', { text: 'undo me' }));
    expectOk(await env.bus.run('undo', {}));
    const row = env.db.select().from(inboxItems).where(eq(inboxItems.id, out.id)).get();
    expect(row === undefined || row.deletedAt !== null).toBe(true);
  });

  it('accepts the importer shape with an already stored attachment', async () => {
    const res = await env.bus.run('capture_text', {
      text: 'note',
      capturedAt: '2026-12-01T10:00:00.000Z',
      attachment: {
        path: '2026/12/01JFAKEFAKEFAKEFAKEFAKEFAK.m4a',
        sha256: 'a'.repeat(64),
        size: 3,
        kind: 'audio',
      },
    });
    expect(res.ok ? null : res.error.code).toBe('validation_error'); // file does not exist
  });
});

describe('capture_audio / capture_image / capture_file', () => {
  it('stores bytes at attachments/YYYY/MM/<ulid>.<ext> and creates the item', async () => {
    const out = expectOk(
      await env.bus.run('capture_audio', { data: WEBM, originalName: 'voice.webm', durationMs: 4200 }),
    );
    const row = env.db.select().from(inboxItems).where(eq(inboxItems.id, out.id)).get()!;
    expect(row).toMatchObject({ kind: 'audio', mime: 'audio/webm', durationMs: 4200, status: 'new' });
    expect(row.attachmentPath).toMatch(/^2026\/12\/[0-9A-Z]{26}\.webm$/);
    const abs = join(env.attachmentsDir, row.attachmentPath!);
    expect(readFileSync(abs)).toEqual(Buffer.from(WEBM));
    expect(row.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('accepts an ArrayBuffer (structured clone from the renderer)', async () => {
    const buf = M4A.slice().buffer;
    const out = expectOk(await env.bus.run('capture_audio', { data: buf, originalName: 'a.m4a' }));
    expect(out.kind).toBe('audio');
  });

  it('rejects disguised or wrong-kind files and leaves no file behind', async () => {
    const r1 = await env.bus.run('capture_image', { data: TEXT, originalName: 'shot.png' });
    expect(r1.ok ? null : r1.error.code).toBe('validation_error');
    const r2 = await env.bus.run('capture_audio', { data: PNG, originalName: 'x.png' });
    expect(r2.ok ? null : r2.error.message).toMatch(/Expected audio/);
    const r3 = await env.bus.run('capture_image', {});
    expect(r3.ok ? null : r3.error.code).toBe('validation_error');
    expect(allFiles(env.attachmentsDir)).toEqual([]);
    expect(env.db.select().from(inboxItems).all()).toHaveLength(0);
  });

  it('capture_file routes images to kind image and text files to kind file', async () => {
    const img = expectOk(await env.bus.run('capture_file', { data: JPG, originalName: 'p.jpg' }));
    const txt = expectOk(await env.bus.run('capture_file', { data: TEXT, originalName: 'notes.txt' }));
    expect([img.kind, txt.kind]).toEqual(['image', 'file']);
    const row = env.db.select().from(inboxItems).where(eq(inboxItems.id, txt.id)).get()!;
    expect(row.attachmentPath).toMatch(/\.txt$/);
    expect(row.originalName).toBe('notes.txt');
  });

  it('accepts an attachment the capture module already stored (hotkey path)', async () => {
    const first = expectOk(await env.bus.run('capture_image', { data: PNG }));
    const stored = env.db.select().from(inboxItems).where(eq(inboxItems.id, first.id)).get()!;
    const out = expectOk(
      await env.bus.run('capture_image', {
        attachment: {
          path: stored.attachmentPath!,
          mime: 'image/png',
          size: PNG.byteLength,
          sha256: stored.sha256!,
          originalName: 'Screenshot.png',
        },
        source: 'hotkey_screenshot',
      }),
    );
    const row = env.db.select().from(inboxItems).where(eq(inboxItems.id, out.id)).get()!;
    expect(row).toMatchObject({ kind: 'image', source: 'hotkey', attachmentPath: stored.attachmentPath });
  });

  it('writes change_log for the insert (undoable) but never logs the bytes', async () => {
    const out = expectOk(await env.bus.run('capture_image', { data: PNG }));
    const log = env.db.select().from(changeLog).where(eq(changeLog.entityId, out.id)).all();
    expect(log).toHaveLength(1);
    expect(JSON.stringify(log[0]!.after)).not.toContain('PNG');
  });
});
