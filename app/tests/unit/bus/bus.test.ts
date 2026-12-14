import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CommandError, defineCommand } from '@core/bus/types';
import { changeLog, preferences, projects } from '@core/db/schema';
import { createTestEnv, expectOk, type TestEnv } from '../../helpers/db';

// Test-only commands (registered via extraCommands, not discovered).
const failAfterWrite = defineCommand({
  name: 'test_fail_after_write',
  description: 'writes a project then throws',
  input: z.object({ name: z.string() }),
  output: z.object({}),
  mutates: true,
  run(ctx, input) {
    ctx.insert(projects, { name: input.name, area: 'business', color: '#000000' });
    throw new CommandError('boom', 'deliberate failure');
  },
});
const badOutput = defineCommand({
  name: 'test_bad_output',
  description: 'returns an invalid output after writing',
  input: z.object({}),
  output: z.object({ n: z.number() }),
  mutates: true,
  run(ctx) {
    ctx.insert(projects, { name: 'Ghost', area: 'business', color: '#000000' });
    return { n: 'not a number' } as unknown as { n: number };
  },
});
const asyncMutating = defineCommand({
  name: 'test_async_mutating',
  description: 'illegal async mutating command',
  input: z.object({}),
  output: z.object({}),
  mutates: true,
  async run() {
    return {};
  },
});
const readOnlyWriter = defineCommand({
  name: 'test_read_only_writer',
  description: 'read-only command that tries to write',
  input: z.object({}),
  output: z.object({}),
  mutates: false,
  run(ctx) {
    ctx.insert(projects, { name: 'Nope', area: 'business', color: '#000000' });
    return {};
  },
});
const batchOfTwo = defineCommand({
  name: 'test_batch_of_two',
  description: 'creates two projects via nested commands, then edits one',
  input: z.object({}),
  output: z.object({ ids: z.array(z.string()) }),
  mutates: true,
  confirm: 'always',
  run(ctx) {
    const a = ctx.run('create_project', { name: 'Alpha' });
    const b = ctx.run('create_project', { name: 'Beta', area: 'career' });
    ctx.update(projects, a.id, { color: '#123456' });
    ctx.softDelete(projects, b.id);
    return { ids: [a.id, b.id] };
  },
});

let env: TestEnv;
beforeEach(() => {
  env = createTestEnv({
    extraCommands: [failAfterWrite, badOutput, asyncMutating, readOnlyWriter, batchOfTwo],
  });
});
afterEach(() => env.close());

const projectCount = () => env.db.select().from(projects).all().length;

describe('command bus', () => {
  it('rejects unknown commands', async () => {
    const res = await env.bus.runRaw('nope', {});
    expect(res).toMatchObject({ ok: false, error: { code: 'unknown_command' } });
  });

  it('returns validation errors with the offending field', async () => {
    const res = await env.bus.run('create_project', { name: '', color: 'red' } as never);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('validation_error');
      expect(res.error.field).toBe('name');
    }
    const res2 = await env.bus.run('create_project', { name: 'X', color: 'red' });
    expect(res2).toMatchObject({ ok: false, error: { code: 'validation_error', field: 'color' } });
  });

  it('runs a mutating command: row, change_log, db:changed, undo token', async () => {
    const res = await env.bus.run('create_project', {
      name: 'Side quest',
      area: 'business',
      color: '#AABBCC',
    });
    const project = expectOk(res);
    expect(project.name).toBe('Side quest');
    expect(project.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(project.createdAt).toBe('2026-12-14T09:00:00.000Z');
    if (!res.ok) throw new Error();
    expect(res.undoToken).toBeDefined();
    expect(res.changes).toHaveLength(1);

    const log = env.db.select().from(changeLog).where(eq(changeLog.batchId, res.undoToken!)).all();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      actor: 'user',
      command: 'create_project',
      entity: 'projects',
      before: null,
    });
    expect(log[0]!.after).toMatchObject({ name: 'Side quest' });

    expect(env.emitted).toContainEqual({
      event: 'db:changed',
      payload: expect.objectContaining({ command: 'create_project', entities: ['projects'], changeCount: 1 }),
    });
  });

  it('domain errors roll back the whole transaction', async () => {
    const before = projectCount();
    const res = await env.bus.runRaw('test_fail_after_write', { name: 'Temp' });
    expect(res).toMatchObject({ ok: false, error: { code: 'boom' } });
    expect(projectCount()).toBe(before);
    expect(env.db.select().from(changeLog).all()).toHaveLength(0);
    expect(env.emitted.filter((e) => e.event === 'db:changed')).toHaveLength(0);
  });

  it('invalid output rolls back too', async () => {
    const before = projectCount();
    const res = await env.bus.runRaw('test_bad_output', {});
    expect(res).toMatchObject({ ok: false, error: { code: 'invalid_output' } });
    expect(projectCount()).toBe(before);
  });

  it('maps unique constraint violations to conflict', async () => {
    expectOk(await env.bus.run('create_project', { name: 'Dup' }));
    const res = await env.bus.run('create_project', { name: 'dup' });
    expect(res).toMatchObject({ ok: false, error: { code: 'conflict', field: 'name' } });
  });

  it('refuses async mutating commands and writes from read-only commands', async () => {
    expect(await env.bus.runRaw('test_async_mutating', {})).toMatchObject({
      ok: false,
      error: { code: 'internal' },
    });
    expect(await env.bus.runRaw('test_read_only_writer', {})).toMatchObject({
      ok: false,
      error: { code: 'read_only' },
    });
  });

  it('read-only commands produce no changes and no events', async () => {
    const res = await env.bus.run('list_projects', {});
    expect(expectOk(res)).toHaveLength(5);
    expect(res.ok && res.undoToken).toBeFalsy();
    expect(env.emitted).toHaveLength(0);
  });

  it('enforces confirm policies for ai/mcp actors', async () => {
    expect(await env.bus.runRaw('test_batch_of_two', {}, { actor: 'ai' })).toMatchObject({
      ok: false,
      error: { code: 'confirmation_required' },
    });
    expectOk(await env.bus.runRaw('test_batch_of_two', {}, { actor: 'ai', confirmed: true }));
  });

  it('nested commands share one batch', async () => {
    const res = await env.bus.runRaw('test_batch_of_two', {});
    if (!res.ok) throw new Error(res.error.message);
    const rows = env.db.select().from(changeLog).where(eq(changeLog.batchId, res.undoToken!)).all();
    expect(rows).toHaveLength(4);
    expect(new Set(rows.map((r) => r.command))).toEqual(new Set(['test_batch_of_two']));
  });

  it('lists commands with JSON schemas', () => {
    const info = env.bus.list().find((c) => c.name === 'create_project')!;
    expect(info.mutates).toBe(true);
    expect(info.inputSchema).toMatchObject({ type: 'object', properties: { name: { type: 'string' } } });
    expect(env.bus.list().find((c) => c.name === 'set_secret')!.exposeToAi).toBe(false);
  });
});

describe('undo', () => {
  it('reverts the latest batch (insert, update, soft delete) and logs the undo itself', async () => {
    const snapshot = JSON.stringify(env.db.select().from(projects).all());
    const res = await env.bus.runRaw('test_batch_of_two', {});
    expect(res.ok).toBe(true);
    expect(projectCount()).toBe(7);

    const undo = expectOk(await env.bus.run('undo', {}));
    expect(undo).toMatchObject({ command: 'test_batch_of_two', restored: 4 });
    expect(JSON.stringify(env.db.select().from(projects).all())).toBe(snapshot);

    const undoRows = env.db.select().from(changeLog).where(eq(changeLog.command, 'undo')).all();
    expect(undoRows).toHaveLength(4);
    const original = env.db.select().from(changeLog).where(eq(changeLog.command, 'test_batch_of_two')).all();
    expect(original.every((r) => r.undoneBy === undoRows[0]!.batchId)).toBe(true);
  });

  it('walks back through history on repeated undo, then reports nothing to undo', async () => {
    expectOk(await env.bus.run('create_project', { name: 'One' }));
    expectOk(await env.bus.run('set_preference', { key: 'work.timezone', value: 'Europe/London' }));
    expectOk(await env.bus.run('undo', {}));
    const tz = env.db.select().from(preferences).where(eq(preferences.key, 'work.timezone')).get();
    expect(tz?.value).toBe('Asia/Kolkata');
    expectOk(await env.bus.run('undo', {}));
    expect(projectCount()).toBe(5);
    // seed rows are system bookkeeping and are never undone
    expect(await env.bus.run('undo', {})).toMatchObject({ ok: false, error: { code: 'nothing_to_undo' } });
  });

  it('refuses to undo when a row changed afterwards (conflict) and leaves data intact', async () => {
    const created = await env.bus.run('create_project', { name: 'Later' });
    if (!created.ok) throw new Error();
    expectOk(await env.bus.runRaw('test_batch_of_two', {}));
    // undo the *older* batch explicitly while a newer one touched other rows — fine
    // now edit the created project out-of-band through another command batch
    const p = created.data;
    const edit = defineCommand({
      name: 'test_edit',
      description: '',
      input: z.object({}),
      output: z.object({}),
      mutates: true,
      run(ctx) {
        ctx.update(projects, p.id, { color: '#FFFFFF' });
        return {};
      },
    });
    const env2Bus = (await import('@core/bus/bus')).createBus({
      db: env.db,
      commands: [...(await import('@core/bus/registry')).discoverCommands(), edit],
      log: () => {},
    });
    expectOk(await env2Bus.runRaw('test_edit', {}));
    const res = await env.bus.run('undo', { batchId: created.undoToken! });
    expect(res).toMatchObject({ ok: false, error: { code: 'conflict' } });
    expect(env.db.select().from(projects).where(eq(projects.id, p.id)).get()?.color).toBe('#FFFFFF');
  });

  it('cannot undo the same batch twice', async () => {
    const created = await env.bus.run('create_project', { name: 'Twice' });
    if (!created.ok) throw new Error();
    expectOk(await env.bus.run('undo', { batchId: created.undoToken! }));
    expect(await env.bus.run('undo', { batchId: created.undoToken! })).toMatchObject({
      ok: false,
      error: { code: 'already_undone' },
    });
  });
});

describe('recorder', () => {
  it('skips no-op updates (no write, no change_log, no event)', async () => {
    const noop = defineCommand({
      name: 'test_noop_update',
      description: '',
      input: z.object({ id: z.string() }),
      output: z.object({ changes: z.number() }),
      mutates: true,
      run(ctx, input) {
        const p = ctx.getOrThrow(projects, input.id);
        ctx.update(projects, input.id, { name: p.name, color: p.color });
        return { changes: ctx.changes.length };
      },
    });
    const { createBus } = await import('@core/bus/bus');
    const bus = createBus({ db: env.db, events: env.events, commands: [noop], log: () => {} });
    const first = env.db.select().from(projects).get()!;
    const res = await bus.runRaw('test_noop_update', { id: first.id });
    expect(res).toMatchObject({ ok: true, data: { changes: 0 }, changes: [] });
    expect(env.db.select().from(changeLog).all()).toHaveLength(0);
    expect(env.db.select().from(projects).where(eq(projects.id, first.id)).get()?.updatedAt).toBe(
      first.updatedAt,
    );
  });
});

describe('preferences', () => {
  it('validates known keys and accepts unknown ones', async () => {
    expect(await env.bus.run('set_preference', { key: 'ai.daily_auto_cap', value: -1 })).toMatchObject({
      ok: false,
      error: { code: 'validation_error' },
    });
    expectOk(await env.bus.run('set_preference', { key: 'ai.daily_auto_cap', value: 80 }));
    expectOk(
      await env.bus.run('set_preference', {
        key: 'learned.deep_work',
        value: 'mornings',
        source: 'ai_suggested',
      }),
    );
    const prefs = expectOk(await env.bus.run('get_preferences', {}));
    expect(prefs['ai.daily_auto_cap']).toBe(80);
    // ai_suggested starts unaccepted, so it is not returned as an active preference
    expect(prefs['learned.deep_work']).toBeUndefined();
    const some = expectOk(await env.bus.run('get_preferences', { keys: ['work.timezone'] }));
    expect(some).toEqual({ 'work.timezone': 'Asia/Kolkata' });
  });
});

describe('secrets', () => {
  it('stores secrets via the platform without logging or returning values', async () => {
    expectOk(await env.bus.run('set_secret', { name: 'openai.api_key', value: 'sk-test-123' }));
    const status = expectOk(
      await env.bus.run('get_secret_status', { names: ['openai.api_key', 'anthropic.api_key'] }),
    );
    expect(status.secrets).toEqual({ 'openai.api_key': true, 'anthropic.api_key': false });
    expect(JSON.stringify(env.db.select().from(changeLog).all())).not.toContain('sk-test-123');
    expect(env.emitted).toContainEqual({ event: 'secrets:changed', payload: { name: 'openai.api_key' } });
  });
});
