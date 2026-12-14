import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateAniosFile } from '@core/importexport';

const base = (operations: unknown[], extra: Record<string, unknown> = {}) => ({
  schema_version: '1.0',
  import_id: 'test-import-0001',
  timezone: 'Asia/Kolkata',
  source: { kind: 'manual' },
  operations,
  ...extra,
});

const errorsOf = (v: unknown) => {
  const r = validateAniosFile(v);
  if (r.ok) throw new Error('expected errors');
  return r.errors;
};

describe('validateAniosFile', () => {
  it('accepts the example weekly plan and converts times to UTC', () => {
    const r = validateAniosFile(
      readFileSync(
        new URL('../../../src/core/importexport/examples/weekly-plan.anios.json', import.meta.url),
        'utf8',
      ),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const block = r.file.operations.find((o) => o.op === 'create_block');
    expect(block?.op === 'create_block' && block.data.start_at).toBe('2026-12-14T04:30:00.000Z');
    const due = r.file.operations.find((o) => o.op === 'create_task' && o.ref === 't_apply');
    expect(due?.op === 'create_task' && due.data.due_at).toBe('2026-12-16T18:29:00.000Z');
  });

  it('applies defaults', () => {
    const r = validateAniosFile(
      base(
        [
          {
            op: 'create_block',
            data: { title: 'Deep work', start_at: '2026-12-15T09:00', end_at: '2026-12-15T10:00' },
          },
        ],
        {
          source: undefined,
        },
      ),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.file.source).toEqual({ kind: 'manual' });
    const op = r.file.operations[0]!;
    expect(op.op === 'create_block' && [op.data.kind, op.data.protected]).toEqual(['flexible', false]);
  });

  it('reports bad JSON', () => {
    expect(errorsOf('{ nope')[0]).toMatchObject({ path: '', code: 'invalid_json' });
  });

  it('reports unsupported schema_version', () => {
    expect(errorsOf({ ...base([]), schema_version: '2.0' })[0]).toMatchObject({
      path: 'schema_version',
      code: 'unsupported_version',
    });
  });

  it('gives precise paths for field errors', () => {
    const errs = errorsOf(
      base([
        { op: 'create_task', data: { title: 'ok' } },
        { op: 'create_task', data: { title: '', priority: 7 } },
        { op: 'create_block', data: { title: 'x', start_at: 'tomorrow 9am', end_at: '2026-12-15T10:00' } },
        { op: 'create_goal', data: { title: 'Numbers', kind: 'numeric' } },
        { op: 'create_task', data: { title: 'typo', estimate: 30 } },
      ]),
    );
    const paths = errs.map((e) => e.path);
    expect(paths).toContain('operations[1].data.title');
    expect(paths).toContain('operations[1].data.priority');
    expect(paths).toContain('operations[2].data.start_at');
    expect(paths).toContain('operations[3].data.target_value');
    expect(errs.find((e) => e.path === 'operations[4].data')?.message).toMatch(/estimate/);
  });

  it('names supported ops for an unknown op', () => {
    const errs = errorsOf(base([{ op: 'delete_everything', data: {} }]));
    expect(errs[0]).toMatchObject({ path: 'operations[0].op', code: 'unknown_op' });
    expect(errs[0]!.message).toContain('create_task');
  });

  it('rejects unknown timezone and top-level keys', () => {
    const errs = errorsOf({ ...base([]), timezone: 'India/Delhi', extra: 1 });
    expect(errs.map((e) => e.path)).toEqual(expect.arrayContaining(['timezone', '']));
  });

  it('rejects end before start after timezone conversion', () => {
    const errs = errorsOf(
      base([
        {
          op: 'create_block',
          data: { title: 'x', start_at: '2026-12-15T10:00', end_at: '2026-12-15T04:00Z' },
        },
      ]),
    );
    expect(errs[0]).toMatchObject({ path: 'operations[0].data.end_at', code: 'invalid_range' });
  });

  describe('refs', () => {
    it('accepts backward refs', () => {
      const r = validateAniosFile(
        base([
          { op: 'create_goal', ref: 'g1', data: { title: 'G' } },
          { op: 'create_task', ref: 't1', data: { title: 'T', goal_ref: 'g1' } },
          {
            op: 'create_block',
            data: { task_ref: 't1', start_at: '2026-12-15T09:00', end_at: '2026-12-15T10:00' },
          },
          {
            op: 'log_goal_progress',
            data: { goal_ref: 'g1', date: '2026-12-15', value_delta: 1, evidence_task_ref: 't1' },
          },
        ]),
      );
      expect(r.ok).toBe(true);
    });

    it('rejects forward, unknown, duplicate and mistyped refs', () => {
      const errs = errorsOf(
        base([
          {
            op: 'create_block',
            data: { task_ref: 't1', start_at: '2026-12-15T09:00', end_at: '2026-12-15T10:00' },
          },
          { op: 'create_task', ref: 't1', data: { title: 'T' } },
          { op: 'create_task', ref: 't1', data: { title: 'T again' } },
          { op: 'create_task', data: { title: 'T', goal_ref: 'nope' } },
          { op: 'create_task', data: { title: 'T', goal_ref: 't1' } },
          { op: 'capture_text', data: { text: 'x', attachment_ref: 'a9' } },
        ]),
      );
      expect(errs).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ path: 'operations[0].data.task_ref', code: 'forward_ref' }),
          expect.objectContaining({ path: 'operations[2].ref', code: 'duplicate_ref' }),
          expect.objectContaining({ path: 'operations[3].data.goal_ref', code: 'unknown_ref' }),
          expect.objectContaining({ path: 'operations[4].data.goal_ref', code: 'ref_type_mismatch' }),
          expect.objectContaining({ path: 'operations[5].data.attachment_ref', code: 'unknown_ref' }),
        ]),
      );
    });

    it('rejects a project used before its create_project op', () => {
      const errs = errorsOf(
        base([
          { op: 'create_task', data: { title: 'T', project: 'Side Hustle' } },
          { op: 'create_project', data: { name: 'side hustle', area: 'business' } },
        ]),
      );
      expect(errs[0]).toMatchObject({ path: 'operations[0].data.project', code: 'forward_ref' });
    });

    it('rejects unsafe attachment paths', () => {
      const errs = errorsOf(
        base([{ op: 'capture_text', data: { text: 'x', attachment_ref: 'a1' } }], {
          attachments: [{ ref: 'a1', path: '../etc/passwd', sha256: 'a'.repeat(64) }],
        }),
      );
      expect(errs[0]).toMatchObject({ path: 'attachments[0].path', code: 'unsafe_path' });
    });
  });
});
