/* eslint-disable @typescript-eslint/no-explicit-any */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildExport,
  exportAniosJson,
  exportAniosZip,
  importAnios,
  readBundle,
  sha256Hex,
  validateAniosFile,
  writeBundle,
} from '@core/importexport';
import { createFakeApp } from './helpers/fakeApp';

const weekly = readFileSync(
  new URL('../../../src/core/importexport/examples/weekly-plan.anios.json', import.meta.url),
  'utf8',
);
const opts = { timezone: 'Asia/Kolkata', now: new Date('2026-12-14T12:00:00Z') };

/** Ops without volatile fields, for comparing two exports. */
const comparable = (text: string) => {
  const f = JSON.parse(text);
  return { timezone: f.timezone, operations: f.operations, attachments: f.attachments };
};

let dirs: string[] = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

describe('export → import round trip', () => {
  it('full export of a populated DB re-imports into an empty DB identically', () => {
    const a = createFakeApp({ seedProjects: true });
    expect(importAnios({ data: weekly }, a.deps).status).toBe('applied');
    const exportA = exportAniosJson(a.readers, opts);
    expect(validateAniosFile(exportA.text).ok).toBe(true);

    const b = createFakeApp();
    const r = importAnios({ data: exportA.text, fileName: 'export.anios.json' }, b.deps);
    expect(r.status).toBe('applied');
    const { imports: _a, ...countsA } = a.counts();
    const { imports: _b, ...countsB } = b.counts();
    expect(countsB).toEqual(countsA);

    const goalValues = (app: typeof a) =>
      app.db.prepare('SELECT title, current_value FROM goals ORDER BY title').all();
    expect(goalValues(b)).toEqual(goalValues(a)); // progress is replayed onto an exported baseline, not double-counted

    const exportB = exportAniosJson(b.readers, opts);
    expect(comparable(exportB.text)).toEqual(comparable(exportA.text));
    // The re-export did not reuse the import_id, but importing A's export twice is a no-op.
    expect(importAnios({ data: exportA.text }, b.deps).status).toBe('already_imported');
  });

  it('exported files contain refs and project names, never database ids', () => {
    const a = createFakeApp({ seedProjects: true });
    importAnios({ data: weekly }, a.deps);
    const { file } = buildExport(a.readers, opts);
    const text = JSON.stringify(file.operations);
    const ids = (
      a.db.prepare('SELECT id FROM tasks UNION SELECT id FROM goals UNION SELECT id FROM projects').all() as {
        id: string;
      }[]
    ).map((r) => r.id);
    for (const id of ids) expect(text).not.toContain(id);
    expect(file.source).toMatchObject({ kind: 'export' });
  });

  it('date-range export pulls in referenced tasks, goals and projects', () => {
    const a = createFakeApp({ seedProjects: true });
    importAnios({ data: weekly }, a.deps);
    // 16 Dec only: two blocks (applications, Client work) — their tasks/goals/projects must come along.
    const { file, warnings } = buildExport(a.readers, {
      ...opts,
      range: { from: '2026-12-16', to: '2026-12-16' },
    });
    const ops = file.operations as any[];
    const blocks = ops.filter((o) => o.op === 'create_block');
    expect(blocks.map((b) => b.data.title).sort()).toEqual([
      'Client work: ship profile edit screen',
      'Send 5 job applications',
    ]);
    expect(
      ops
        .filter((o) => o.op === 'create_project')
        .map((o) => o.data.name)
        .sort(),
    ).toEqual(['Career', 'Client work']);
    expect(ops.filter((o) => o.op === 'create_goal').map((o) => o.data.title)).toEqual([
      'Get a senior engineering offer',
    ]);
    expect(ops.filter((o) => o.op === 'record_checkin')).toHaveLength(0);
    expect(warnings).toEqual([]);

    const b = createFakeApp();
    expect(importAnios({ data: file }, b.deps).status).toBe('applied');
    expect(b.counts()).toMatchObject({ plan_blocks: 2, projects: 2, goals: 1 });
  });

  it('ZIP export carries attachments and round-trips with sha256 verification', () => {
    const attA = mkdtempSync(path.join(tmpdir(), 'anios-a-'));
    const attB = mkdtempSync(path.join(tmpdir(), 'anios-b-'));
    dirs.push(attA, attB);
    const a = createFakeApp({ attachmentsDir: attA });
    const audio = new TextEncoder().encode('RIFF....fake wav');
    const bundle = writeBundle(
      {
        schema_version: '1.0',
        import_id: 'zip-seed-0001',
        timezone: 'Asia/Kolkata',
        operations: [
          {
            op: 'capture_text',
            data: { text: 'call notes', attachment_ref: 'a1', captured_at: '2026-12-14T09:15' },
          },
        ],
        attachments: [{ ref: 'a1', path: 'x/notes.wav', sha256: sha256Hex(audio) }],
      },
      { 'x/notes.wav': audio },
    );
    expect(importAnios({ data: bundle }, a.deps).status).toBe('applied');

    const zip = exportAniosZip(a.readers, opts);
    expect(zip.warnings).toEqual([]);
    const read = readBundle(zip.bytes);
    const manifest = JSON.parse(read.manifestText);
    expect(manifest.attachments).toHaveLength(1);
    expect(read.files.get(manifest.attachments[0].path)).toEqual(audio);

    const b = createFakeApp({ attachmentsDir: attB });
    expect(importAnios({ data: zip.bytes }, b.deps).status).toBe('applied');
    const item = b.db.prepare('SELECT * FROM inbox_items').get() as any;
    expect(item).toMatchObject({
      kind: 'audio',
      raw_text: 'call notes',
      created_at: '2026-12-14T03:45:00.000Z',
    });

    // A plain JSON export cannot carry the file, so it says so.
    expect(exportAniosJson(a.readers, opts).warnings[0]).toMatch(/ZIP export/);
  });
});
