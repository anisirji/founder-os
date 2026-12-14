import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CommandError, defineCommand } from '@core/bus/types';
import { imports, projects } from '@core/db/schema';
import { applyImport, prepareImport } from '@core/importexport';
import { importerDepsFromCtx } from '@core/importexport/appAdapter';
import { camelizeKeys, snakeField, snakeifyKeys } from '@core/adapters/case';
import { createTestEnv, expectOk } from '../../helpers/db';

// Test-only stand-in for the domain's future `import_anios` command (README wiring).
const importCmd = defineCommand({
  name: 'test_import_anios',
  description: 'Import an .anios.json text (test only).',
  input: z.object({ text: z.string() }),
  output: z.object({ status: z.string() }).passthrough(),
  mutates: true,
  run(ctx, input) {
    const deps = importerDepsFromCtx(ctx);
    const prepared = prepareImport({ data: input.text, fileName: 'x.anios.json' }, deps);
    if (!prepared.ok) throw new CommandError('validation_error', prepared.errors[0]!.message);
    const result = applyImport(prepared.plan, deps);
    if (result.status === 'failed') throw new CommandError(result.error.code, result.error.message);
    return result as { status: string };
  },
});

const file = JSON.stringify({
  schema_version: '1.0',
  import_id: 'adapter-test-1',
  timezone: 'Asia/Kolkata',
  operations: [
    { op: 'create_project', ref: 'p1', data: { name: 'Acme', area: 'business' } },
    { op: 'create_project', ref: 'p2', data: { name: 'career', area: 'career' } },
  ],
});

describe('import/export app adapter', () => {
  it('imports through nested commands in one undoable batch, once', async () => {
    const env = createTestEnv({ extraCommands: [importCmd] });
    const before = env.db.select().from(projects).all().length;
    const res = expectOk(await env.bus.run('test_import_anios' as never, { text: file } as never));
    expect((res as { status: string }).status).toBe('applied');
    // "career" matches the seeded Career project case-insensitively → reused, not duplicated
    expect(env.db.select().from(projects).all().length).toBe(before + 1);
    expect(env.db.select().from(imports).all()).toHaveLength(1);

    const again = expectOk(await env.bus.run('test_import_anios' as never, { text: file } as never));
    expect((again as { status: string }).status).toBe('already_imported');

    const undone = expectOk(await env.bus.run('undo', {}));
    expect(undone.command).toBe('test_import_anios');
    expect(env.db.select().from(projects).all().length).toBe(before);
    expect(env.db.select().from(imports).all()).toHaveLength(0);
    env.close();
  });

  it('converts key case at the boundary', () => {
    expect(
      camelizeKeys({ project_id: 'p', indicators: [{ weekly_target: 3 }], data: new Uint8Array(1) }),
    ).toEqual({
      projectId: 'p',
      indicators: [{ weeklyTarget: 3 }],
      data: new Uint8Array(1),
    });
    expect(snakeifyKeys({ dueAt: 'x', nested: { estimateMin: 5 } })).toEqual({
      due_at: 'x',
      nested: { estimate_min: 5 },
    });
    expect(snakeField('indicators.0.weeklyTarget')).toBe('indicators.0.weekly_target');
  });
});
