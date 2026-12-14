/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import {
  buildToolSpecs,
  createToolExecutor,
  defaultCountEntities,
  toAnthropicToolDefs,
  toOpenAIToolDefs,
} from '@core/ai/index.js';
import { COMMANDS, fakeRunCommand } from './helpers/commands.js';

const blocks = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ title: `b${i}`, start_at: 's', end_at: 'e' }));
let id = 0;
const mk = (extra: Partial<Parameters<typeof createToolExecutor>[0]> = {}) => {
  const f = fakeRunCommand();
  const exec = createToolExecutor({
    commands: COMMANDS,
    runCommand: f.run,
    batchId: 'batch_1',
    newId: () => `c${++id}`,
    ...extra,
  });
  return { exec, calls: f.calls };
};

describe('tool executor gating', () => {
  it('apply_schedule never executes from the AI; returns needs_confirmation with preview', async () => {
    const { exec, calls } = mk({
      preview: async (name, input: any) => ({ dryRun: name, count: input.blocks.length }),
    });
    const out = await exec.handle({
      id: 't1',
      name: 'apply_schedule',
      input: { date: '2026-12-14', blocks: blocks(1) },
    });
    expect(calls).toHaveLength(0);
    expect(out.isError).toBe(false);
    expect(out.needsConfirmation).toMatchObject({
      status: 'needs_confirmation',
      command: 'apply_schedule',
      entity_count: 1,
      preview: { dryRun: 'apply_schedule', count: 1 },
    });
    expect(JSON.parse(out.content)).toMatchObject({ status: 'needs_confirmation' });
    expect(exec.pending()).toHaveLength(1);
  });

  it('mutating call touching > 3 entities needs confirmation; 3 executes', async () => {
    const { exec, calls } = mk();
    const big = await exec.handle({ id: 't', name: 'drop_tasks', input: { ids: ['a', 'b', 'c', 'd'] } });
    expect(big.needsConfirmation?.entity_count).toBe(4);
    expect(calls).toHaveLength(0);
    const small = await exec.handle({ id: 't', name: 'drop_tasks', input: { ids: ['a', 'b', 'c'] } });
    expect(small.needsConfirmation).toBeUndefined();
    expect(calls).toHaveLength(1);
  });

  it('read-only calls with many entities are not gated', async () => {
    const { exec, calls } = mk();
    const out = await exec.handle({
      id: 't',
      name: 'propose_schedule',
      input: { date: 'd', blocks: blocks(8) },
    });
    expect(out.needsConfirmation).toBeUndefined();
    expect(calls[0]).toMatchObject({ name: 'propose_schedule', ctx: { actor: 'ai', batchId: 'batch_1' } });
    expect(out.data).toMatchObject({ diff: { added: 2 } });
  });

  it('approve runs the gated command in the same batch (one undo); discard drops it', async () => {
    const { exec, calls } = mk();
    const a = await exec.handle({ id: 't', name: 'apply_schedule', input: { date: 'd', blocks: blocks(5) } });
    const b = await exec.handle({ id: 't', name: 'drop_tasks', input: { ids: ['1', '2', '3', '4', '5'] } });
    const res = await exec.approve(a.needsConfirmation!.confirmation_id);
    expect(res.ok).toBe(true);
    expect(calls).toEqual([
      {
        name: 'apply_schedule',
        input: { date: 'd', blocks: blocks(5) },
        ctx: { actor: 'ai', batchId: 'batch_1' },
      },
    ]);
    expect(exec.discard(b.needsConfirmation!.confirmation_id)).toBe(true);
    expect(exec.pending()).toHaveLength(0);
    expect((await exec.approve('nope')).ok).toBe(false);
  });

  it('validates input with the command Zod schema before running', async () => {
    const { exec, calls } = mk();
    const out = await exec.handle({ id: 't', name: 'create_task', input: { title: '' } });
    expect(out.isError).toBe(true);
    expect(JSON.parse(out.content).error.code).toBe('invalid_input');
    expect(calls).toHaveLength(0);
  });

  it('unknown and never-AI commands are refused', async () => {
    const { exec, calls } = mk();
    expect((await exec.handle({ id: 't', name: 'drop_database', input: {} })).isError).toBe(true);
    expect((await exec.handle({ id: 't', name: 'restore_backup', input: { path: '/x' } })).isError).toBe(
      true,
    );
    expect(calls).toHaveLength(0);
  });

  it('runCommand throwing becomes an error result (loop keeps going)', async () => {
    const exec = createToolExecutor({
      commands: COMMANDS,
      batchId: 'b',
      runCommand: async () => {
        throw new Error('db locked');
      },
    });
    const out = await exec.handle({ id: 't', name: 'list_tasks', input: {} });
    expect(out.isError).toBe(true);
    expect(out.content).toContain('db locked');
  });

  it('large results are truncated for the model', async () => {
    const exec = createToolExecutor({
      commands: COMMANDS,
      batchId: 'b',
      maxResultChars: 500,
      runCommand: async () => ({ ok: true, data: 'x'.repeat(5000) }),
    });
    const out = await exec.handle({ id: 't', name: 'list_tasks', input: {} });
    expect(out.content.length).toBeLessThanOrEqual(600);
    expect(JSON.parse(out.content).truncated).toBe(true);
  });

  it('defaultCountEntities', () => {
    expect(defaultCountEntities({ a: [1, 2], b: [1, 2, 3, 4, 5] })).toBe(5);
    expect(defaultCountEntities({ title: 'x' })).toBe(1);
    expect(defaultCountEntities([1, 2])).toBe(2);
  });
});

describe('tools from commands', () => {
  it('filters, orders deterministically, and annotates descriptions', () => {
    const specs = buildToolSpecs(COMMANDS);
    const names = specs.map((s) => s.name);
    expect(names).toEqual([...names].sort());
    expect(names).not.toContain('restore_backup');
    expect(specs.find((s) => s.name === 'apply_schedule')!.description).toMatch(/preview/);
    expect(specs.find((s) => s.name === 'list_tasks')!.description).toMatch(/Read-only/);
    expect(
      buildToolSpecs(COMMANDS, { readOnly: true }).every((s) =>
        ['get_day_plan', 'list_tasks', 'propose_schedule'].includes(s.name),
      ),
    ).toBe(true);
    expect(
      buildToolSpecs(COMMANDS, { include: ['propose_schedule', 'get_day_plan'] }).map((s) => s.name),
    ).toEqual(['propose_schedule', 'get_day_plan']);
  });

  it('emits wire formats for both providers', () => {
    const specs = buildToolSpecs(COMMANDS, { include: ['create_task'] });
    const a = toAnthropicToolDefs(specs)[0]!;
    expect(a.input_schema.type).toBe('object');
    expect(a.input_schema.required).toEqual(['title']);
    const o = toOpenAIToolDefs(specs)[0]!;
    expect(o.strict).toBe(true);
    expect(o.parameters.required).toEqual(['title', 'project', 'estimate_min']);
    expect((o.parameters.properties as any).estimate_min.type).toEqual(['integer', 'null']);
  });
});
