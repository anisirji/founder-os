import { readFileSync, existsSync, rmSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { count, isNull } from 'drizzle-orm';
import { changeLog, goals, imports, planBlocks, projects, tasks } from '@core/db/schema';
import { expectOk, type TestEnv } from '../../helpers/db';
import { FIXTURES } from '../reports/goldenWeek';
import { connectEnv } from './stubs';

const ANIOS = join(FIXTURES, 'golden-week.anios.json');
let env: TestEnv;
afterEach(() => env?.close());

const n = (t: typeof tasks | typeof goals | typeof planBlocks | typeof projects) =>
  env.db.select({ n: count() }).from(t).where(isNull(t.deletedAt)).get()!.n;

describe('import_anios / preview_import', () => {
  it('previews without writing, applies once as actor import, second time is a notice', async () => {
    env = connectEnv();
    const before = { tasks: n(tasks), goals: n(goals), blocks: n(planBlocks), projects: n(projects) };
    const preview = expectOk(await env.bus.run('import_anios', { path: ANIOS }));
    expect(preview.applied).toBe(false);
    expect(preview.status).toBe('ready');
    expect(preview.preview!.counts).toMatchObject({ create_task: 29, create_goal: 6, create_block: 35 });
    expect(preview.summary).toContain('29 tasks, 6 goals, 35 blocks');
    expect(n(tasks)).toBe(before.tasks);

    const applied = expectOk(await env.bus.run('import_anios', { path: ANIOS, confirm: true }));
    expect(applied).toMatchObject({ applied: true, status: 'applied' });
    expect(applied.batch_id).toBeTruthy();
    expect(n(tasks) - before.tasks).toBe(29);
    expect(n(goals) - before.goals).toBe(6);
    expect(n(planBlocks) - before.blocks).toBe(35);
    expect(n(projects)).toBe(before.projects);
    expect(env.db.select().from(imports).all()).toHaveLength(1);
    const actors = new Set(
      env.db
        .select({ a: changeLog.actor })
        .from(changeLog)
        .all()
        .map((r) => r.a),
    );
    expect([...actors]).toEqual(['import']);
    const b = env.db
      .select()
      .from(planBlocks)
      .all()
      .find((x) => x.title === 'DSA: 4 graph problems')!;
    expect(b.startAt).toBe('2026-12-07T03:30:00.000Z');

    const again = expectOk(await env.bus.run('import_anios', { path: ANIOS, confirm: true }));
    expect(again).toMatchObject({ applied: false, status: 'already_imported' });
    expect(n(tasks) - before.tasks).toBe(29);

    // one ⌘Z removes the whole import
    expectOk(await env.bus.run('undo', { batchId: applied.batch_id! }));
    expect(n(tasks)).toBe(before.tasks);
    expect(env.db.select().from(imports).where(isNull(imports.deletedAt)).all()).toHaveLength(0);
  });

  it('rejects an invalid file as a whole and names the op field', async () => {
    env = connectEnv();
    const f = JSON.parse(readFileSync(ANIOS, 'utf8'));
    f.import_id = 'bad-file-0001';
    f.operations[20].data.estimate_min = -5;
    const before = n(tasks);
    const res = await env.bus.run('import_anios', { text: JSON.stringify(f), confirm: true });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toMatch(/validation/);
    expect(JSON.stringify(res.error)).toMatch(/operations.20|estimate_min/);
    expect(n(tasks)).toBe(before);
    const pv = expectOk(await env.bus.run('preview_import', { text: JSON.stringify(f) }));
    expect(pv.status).toBe('invalid');
  });

  it('accepts bytes from the renderer and validates input', async () => {
    env = connectEnv();
    const pv = expectOk(
      await env.bus.run('preview_import', {
        bytes: new Uint8Array(readFileSync(ANIOS)),
        fileName: 'g.anios.json',
      }),
    );
    expect(pv.status).toBe('ready');
    expect((await env.bus.run('preview_import', {})).ok).toBe(false);
    expect((await env.bus.run('preview_import', { path: 'relative.json' })).ok).toBe(false);
  });
});

describe('export_anios', () => {
  it('exports a range that re-imports into an empty profile with the same counts', async () => {
    env = connectEnv();
    const dir = mkdtempSync(join(tmpdir(), 'anios-export-'));
    env.platform.paths.userData = dir;
    env.clock.now = new Date('2026-12-06T14:30:00.000Z');
    expectOk(await env.bus.run('import_anios', { path: ANIOS, confirm: true }));
    const out = expectOk(await env.bus.run('export_anios', { from: '2026-12-07', to: '2026-12-13' }));
    expect(existsSync(out.path)).toBe(true);
    const text = readFileSync(out.path, 'utf8');
    expect(text).not.toMatch(/api_key|sk-/);
    const counts = { tasks: n(tasks), goals: n(goals), blocks: n(planBlocks) };
    env.close();
    env = connectEnv();
    const base = { tasks: n(tasks), goals: n(goals), blocks: n(planBlocks) };
    expectOk(await env.bus.run('import_anios', { path: out.path, confirm: true }));
    expect(n(tasks) - base.tasks).toBe(counts.tasks);
    expect(n(goals) - base.goals).toBe(counts.goals);
    expect(n(planBlocks) - base.blocks).toBe(counts.blocks);
    const zip = expectOk(await env.bus.run('export_anios', { format: 'zip' }));
    expect(zip.format).toBe('zip');
    expect((await env.bus.run('export_anios', { from: '2026-12-07' })).ok).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });

  it('publishes the JSON schema', async () => {
    env = connectEnv();
    const s = expectOk(await env.bus.run('get_anios_schema', {}));
    expect(JSON.parse(s.text).$schema).toContain('json-schema.org');
  });
});
