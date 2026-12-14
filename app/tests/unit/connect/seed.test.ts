import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { openDatabase } from '@core/db/client';
import { seedDefaults } from '@core/db/seed';
import { getAllPreferences } from '@core/preferences/read';
import { dayTemplates, goals, planBlocks, projectMap, projects, tasks } from '@core/db/schema';
import {
  EXAMPLE_PARKED,
  EXAMPLE_TEMPLATES,
  loadSeed,
  mondayOf,
  parseParked,
  shiftPlan,
} from '@core/importexport/seed';
import { expectOk, type TestEnv } from '../../helpers/db';
import { connectEnv } from './stubs';

let env: TestEnv;
const dirs: string[] = [];
afterEach(() => {
  env?.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const live = <
  T extends typeof tasks | typeof goals | typeof planBlocks | typeof dayTemplates | typeof projectMap,
>(
  t: T,
) => env.db.select().from(t).where(isNull(t.deletedAt)).all();

/** A userData folder with an owner seed in `seed/`. */
function ownerUserData(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'founderos-seed-'));
  dirs.push(root);
  mkdirSync(join(root, 'seed'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, 'seed', name), text);
  return root;
}

const OWNER_PLAN = JSON.stringify({
  schema_version: '1.0',
  import_id: 'my-own-plan',
  timezone: 'UTC',
  operations: [
    { op: 'create_project', data: { name: 'Acme Labs', area: 'business', color: '#4FB3A9' } },
    { op: 'create_task', ref: 't1', data: { title: 'Write the investor update', project: 'Acme Labs' } },
    { op: 'create_task', ref: 't2', data: { title: 'Call the accountant' } },
  ],
});

describe('first-run seed (DECISIONS §21)', () => {
  it('parses the bundled example parking lot and templates', () => {
    expect(EXAMPLE_PARKED.items).toHaveLength(6);
    expect(EXAMPLE_PARKED.items[0]).toMatchObject({ project: 'Side project', group: 'queued' });
    expect(EXAMPLE_PARKED.items.find((i) => i.group === 'frozen')!.project).toBeNull();
    expect(EXAMPLE_PARKED.statuses).toContainEqual({ project: 'Learning', status: 'queued' });
    expect(parseParked('## Frozen\n| Item | Project |\n|---|---|\n| "X" | none |\n').items).toEqual([
      { title: 'X', project: null, group: 'frozen', note: null },
    ]);
    expect(EXAMPLE_TEMPLATES.day_templates).toHaveLength(7);
  });

  it('moves the example plan to the current week in the app timezone', () => {
    expect(mondayOf(new Date('2027-01-06T12:00:00Z'), 'UTC')).toBe('2027-01-04');
    expect(mondayOf(new Date('2027-01-03T20:00:00Z'), 'Asia/Kolkata')).toBe('2027-01-04'); // Mon 01:30 IST
    const out = shiftPlan(
      {
        timezone: 'UTC',
        operations: [{ op: 'create_block', data: { start_at: '2026-12-16T09:00', title: 'x' } }],
      },
      { anchorMonday: '2026-12-14', now: new Date('2027-01-06T12:00:00Z'), timeZone: 'Europe/Berlin' },
    ) as { timezone: string; operations: { data: { start_at: string; title: string } }[] };
    expect(out.timezone).toBe('Europe/Berlin');
    expect(out.operations[0]!.data).toEqual({ start_at: '2027-01-06T09:00', title: 'x' });
  });

  it('previews without writing, applies in one batch, is idempotent, and undoes as one step', async () => {
    env = connectEnv({ now: new Date('2026-12-14T03:00:00.000Z') });
    const pv = expectOk(await env.bus.run('seed_import', {}));
    expect(pv.applied).toBe(false);
    expect(pv.source).toBe('example');
    expect(pv.plan.status).toBe('ready');
    expect(pv.plan.preview!.summary).toBe('Will create 14 tasks, 7 goals, 31 blocks');
    expect(pv.templates.days).toBe(7);
    expect(pv.parked.items).toHaveLength(6);
    expect(live(tasks)).toHaveLength(0);

    const res = expectOk(await env.bus.run('seed_import', { confirm: true }));
    expect(res.applied).toBe(true);
    expect(live(tasks)).toHaveLength(14 + 6);
    expect(live(tasks).filter((t) => t.status === 'parked')).toHaveLength(6);
    expect(live(goals)).toHaveLength(7);
    expect(live(planBlocks)).toHaveLength(31);
    expect(live(dayTemplates)).toHaveLength(7);
    expect(live(projectMap)).toHaveLength(7);
    const learning = env.db.select().from(projects).where(eq(projects.name, 'Learning')).get()!;
    expect(learning.status).toBe('queued');
    const mon = env.db
      .select()
      .from(dayTemplates)
      .where(and(eq(dayTemplates.weekday, 1)))
      .get()!;
    const career = env.db.select().from(projects).where(eq(projects.name, 'Career')).get()!;
    expect(mon.blocks[0]).toMatchObject({ start: '09:00', title: 'Job search', projectId: career.id });
    expect(mon.blocks.some((b) => b.focusProjectSlot)).toBe(true);
    // The example week is this week, in the app timezone (default Asia/Kolkata): Mon 09:00 IST = 03:30Z.
    const first = env.db.select().from(planBlocks).orderBy(asc(planBlocks.startAt)).get()!;
    expect(first.startAt).toBe('2026-12-14T03:30:00.000Z');

    const again = expectOk(await env.bus.run('seed_import', { confirm: true }));
    expect(again.plan.status).toBe('already_imported');
    expect(live(tasks)).toHaveLength(20);
    expect(live(dayTemplates)).toHaveLength(7);

    expectOk(await env.bus.run('undo', { batchId: res.batch_id! }));
    expect(live(tasks)).toHaveLength(0);
    expect(live(dayTemplates)).toHaveLength(0);
    expect(env.db.select().from(projects).where(eq(projects.name, 'Learning')).get()!.status).toBe('active');
  });

  it('lands the example in a later week when first run happens later', async () => {
    env = connectEnv({ now: new Date('2027-01-06T06:00:00.000Z') });
    expectOk(await env.bus.run('seed_import', { confirm: true }));
    const first = env.db.select().from(planBlocks).orderBy(asc(planBlocks.startAt)).get()!;
    expect(first.startAt).toBe('2027-01-04T03:30:00.000Z');
  });

  it('prefers an owner seed in <userData>/seed/ over the bundled example', async () => {
    env = connectEnv({ now: new Date('2026-12-14T03:00:00.000Z') });
    env.platform.paths.userData = ownerUserData({
      'plan.anios.json': OWNER_PLAN,
      'parked.md': '## Frozen\n| Item | Project |\n|---|---|\n| Learn the banjo | none |\n',
    });
    const pv = expectOk(await env.bus.run('seed_import', {}));
    expect(pv.source).toBe('owner');
    expect(pv.plan.preview!.summary).toBe('Will create 1 project, 2 tasks');
    expect(pv.templates.days).toBe(0);
    expect(pv.parked.items).toEqual(['Learn the banjo']);

    const res = expectOk(await env.bus.run('seed_import', { confirm: true }));
    expect(res.applied).toBe(true);
    expect(
      live(tasks)
        .map((t) => t.title)
        .sort(),
    ).toEqual(['Call the accountant', 'Learn the banjo', 'Write the investor update']);
    expect(live(dayTemplates)).toHaveLength(0);
    expect(
      loadSeed({ userData: env.platform.paths.userData, now: new Date(), timeZone: 'UTC' }).planText,
    ).toBe(OWNER_PLAN);
  });

  it('ignores a seed folder without a plan file', () => {
    const userData = ownerUserData({ 'parked.md': '## Frozen\n' });
    expect(loadSeed({ userData, now: new Date(), timeZone: 'UTC' }).source).toBe('example');
    expect(loadSeed({ userData: null, now: new Date(), timeZone: 'UTC' }).source).toBe('example');
  });

  it('starts an empty database with the owner seed projects and name, and never touches an existing one', () => {
    const userData = ownerUserData({ 'plan.anios.json': OWNER_PLAN, 'profile.json': '{ "name": "Sam" }' });
    const { db, sqlite } = openDatabase(':memory:');
    expect(seedDefaults(db, new Date(), { seedDir: join(userData, 'seed') }).projects).toBe(1);
    const names = (sqlite.prepare('SELECT name FROM projects').all() as { name: string }[]).map(
      (r) => r.name,
    );
    expect(names).toEqual(['Acme Labs']);
    expect(getAllPreferences(db)['profile.name']).toBe('Sam');
    // A later start (e.g. the seed folder appears afterwards) changes nothing.
    expect(seedDefaults(db, new Date(), { seedDir: join(userData, 'seed') })).toEqual({
      projects: 0,
      preferences: 0,
    });

    const generic = openDatabase(':memory:');
    seedDefaults(generic.db);
    expect(getAllPreferences(generic.db)['profile.name']).toBe('');
  });

  it('sends a test notification', async () => {
    env = connectEnv();
    expectOk(await env.bus.run('send_test_notification', {}));
    expect(env.platform.calls.filter((c) => c.fn === 'notify')).toHaveLength(1);
  });
});
