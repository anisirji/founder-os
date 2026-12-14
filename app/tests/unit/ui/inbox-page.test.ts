import { describe, expect, it } from 'vitest';
import { attentionCount, relativeLabel, toExtractionVM, toItemVM, toOriginal } from '@ui/pages/Inbox/mappers';
import { diffRows } from '@ui/panels/AiPanel/proposal';

const base = {
  id: 'i1',
  kind: 'text' as const,
  rawText: '\n  Call Priya\nabout Learning',
  attachmentPath: null,
  mime: null,
  sizeBytes: null,
  originalName: null,
  previewPath: null,
  durationMs: null,
  source: 'ui' as const,
  transcript: null,
  status: 'ready' as const,
  error: null,
  createdAt: '2026-12-14T09:00:00.000Z',
  updatedAt: '2026-12-14T09:00:00.000Z',
};

describe('inbox mappers', () => {
  it('item VM: first non-empty line, counts, duration', () => {
    const vm = toItemVM(
      { ...base, proposedCount: 2, extractionCount: 3 },
      new Date('2026-12-14T09:10:00.000Z'),
    );
    expect(vm).toMatchObject({
      id: 'i1',
      preview: 'Call Priya',
      status: 'ready',
      extractionCount: 2,
      createdLabel: '10 min ago',
    });
    const audio = toItemVM({
      ...base,
      kind: 'audio',
      rawText: null,
      durationMs: 65_400,
      proposedCount: 0,
      extractionCount: 0,
    });
    expect(audio).toMatchObject({ preview: 'Voice note', durationSec: 65 });
    expect(audio.extractionCount).toBeUndefined();
  });

  it('relative labels', () => {
    const now = new Date('2026-12-14T09:00:30.000Z');
    expect(relativeLabel('2026-12-14T09:00:00.000Z', now)).toBe('just now');
  });

  it('originals: audio and image need a blob URL; files show size', () => {
    expect(toOriginal({ ...base, kind: 'audio', transcript: 'hi' }, 'blob:x')).toMatchObject({
      kind: 'audio',
      url: 'blob:x',
      transcript: 'hi',
    });
    expect(toOriginal({ ...base, kind: 'image' }, null).kind).toBe('text');
    expect(toOriginal({ ...base, kind: 'file', originalName: 'a.pdf', sizeBytes: 2_500_000 }, null)).toEqual({
      kind: 'file',
      name: 'a.pdf',
      sizeLabel: '2.4 MB',
    });
  });

  it('extraction VM fields', () => {
    const vm = toExtractionVM({
      id: 'x1',
      inboxItemId: 'i1',
      type: 'task',
      payload: { title: 'Fix login', estimateMin: 90, projectId: 'p1' },
      status: 'accepted',
      createdEntityId: 't1',
      fingerprint: 'f',
      createdAt: base.createdAt,
    });
    expect(vm).toMatchObject({ title: 'Fix login', projectId: 'p1', createdEntityLabel: 'task' });
    expect(vm.fields).toEqual([{ label: 'Estimate', value: '1h 30m' }]);
  });

  it('nav badge counts items that need attention', () => {
    const row = (status: typeof base.status | 'new' | 'done' | 'needs_key' | 'processing') => ({
      ...base,
      status,
      proposedCount: 0,
      extractionCount: 0,
    });
    expect(
      attentionCount([row('ready'), row('new'), row('done'), row('needs_key'), row('processing')] as never),
    ).toBe(3);
  });
});

describe('AI preview diff rows', () => {
  it('reads changes from a proposal, falling back to the input blocks', () => {
    expect(
      diffRows({ changes: [{ op: 'delete', title: 'Instagram', id: 'b1' }] }, null).map((r) => [
        r.op,
        r.title,
      ]),
    ).toEqual([['remove', 'Instagram']]);
    const rows = diffRows(undefined, {
      blocks: [{ title: 'Prep', startAt: '2026-12-14T03:45:00.000Z', endAt: '2026-12-14T04:30:00.000Z' }],
    });
    expect(rows[0]).toMatchObject({ op: 'add', title: 'Prep' });
    expect(rows[0]!.after).toMatch(/–/);
  });
});

describe('plan proposal rows (propose_schedule output)', () => {
  it('reads created / moved / deleted', () => {
    const rows = diffRows(
      {
        created: [{ title: 'Prep', startAt: '2026-12-14T03:45:00.000Z', endAt: '2026-12-14T04:30:00.000Z' }],
        moved: [{ id: 'b2', title: 'Client work' }],
        deleted: ['b3'],
      },
      null,
    );
    expect(rows.map((r) => r.op)).toEqual(['add', 'move', 'remove']);
  });
});
