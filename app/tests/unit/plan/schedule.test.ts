import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { camelizeKeys } from '@core/adapters/case';
import { createTestEnv, expectOk, type TestEnv } from '../../helpers/db';
import { allBlocks, changeCount, currentBlocks, insertTask, ist, projectId, revisions } from './helpers';

const FRI = '2026-12-11';
const MON = '2026-12-14';

let env: TestEnv;
afterEach(() => env.close());

/** Golden Friday (ACCEPTANCE S3-20): the imported plan plus the protected Google interview 10–11. */
async function setupFriday() {
  const col = projectId(env, 'Client work');
  const career = projectId(env, 'Career');
  const pd = projectId(env, 'Personal');
  const ast = projectId(env, 'Side project');
  const mk = async (title: string, p: string | null, s: string, e: string, extra: object = {}) =>
    expectOk(
      await env.bus.run('create_block', {
        title,
        projectId: p,
        startAt: ist(FRI, s),
        endAt: ist(FRI, e),
        ...extra,
      }),
    ).id;
  const ids = {
    col: await mk('Client work: push notification settings', col, '09:00', '11:00'),
    dsa: await mk('DSA: 4 tree problems', career, '11:00', '12:30', { kind: 'fixed' }),
    apps: await mk('Send 5 job applications', career, '12:30', '13:30'),
    pd: await mk('Personal pricing page', pd, '14:00', '15:00'),
    insta: await mk('Write 3 Instagram posts for admissions', ast, '16:00', '17:00'),
  };
  // Google meeting placed by sync on top of the Client work block.
  const iv = expectOk(
    await env.bus.runRaw(
      'create_block',
      {
        title: 'Technical interview — Zeta',
        projectId: career,
        startAt: ist(FRI, '10:00'),
        endAt: ist(FRI, '11:00'),
        kind: 'meeting',
        protected: true,
        calendarSource: 'google',
        externalEventId: 'g1',
      },
      { actor: 'system' },
    ),
  ) as { id: string };
  return { ...ids, iv: iv.id };
}

function fridayProposal(ids: Awaited<ReturnType<typeof setupFriday>>, extra: object[] = []) {
  return {
    upserts: [
      {
        title: 'Interview prep',
        projectId: projectId(env, 'Career'),
        startAt: ist(FRI, '09:15'),
        endAt: ist(FRI, '10:00'),
      },
      { id: ids.col, startAt: ist(FRI, '11:00'), endAt: ist(FRI, '13:00') },
      { id: ids.apps, startAt: ist(FRI, '14:00'), endAt: ist(FRI, '15:00') },
      { id: ids.pd, startAt: ist(FRI, '15:00'), endAt: ist(FRI, '16:00') },
      ...extra,
    ],
    deletes: [ids.insta],
    reason: 'Move Client work after my interview, 45 min prep',
  };
}

describe('propose_schedule / apply_schedule (S3-20 … S3-26)', () => {
  beforeEach(() => {
    env = createTestEnv({ now: new Date(ist(FRI, '08:00')) });
  });

  it('propose is read-only, returns the diff and broadcasts plan:proposal (S3-21)', async () => {
    const ids = await setupFriday();
    // the DSA block (fixed) sits at 11:00–12:30, so move it out of the way first as the user would
    expectOk(
      await env.bus.run('move_block', {
        id: ids.dsa,
        startAt: ist(FRI, '17:00'),
        endAt: ist(FRI, '18:30'),
        confirmLocked: true,
      }),
    );
    const blocks = allBlocks(env);
    const log = changeCount(env);
    const revs = revisions(env);
    env.emitted.length = 0;
    const p = expectOk(await env.bus.runRaw('propose_schedule', fridayProposal(ids), { actor: 'ai' })) as {
      ok: boolean;
      changeCount: number;
      needsPreview: boolean;
      created: { localStart: string; ref: string }[];
      moved: { id: string; after: { localStart: string; localEnd: string } }[];
      deleted: { id: string }[];
      apply: { upserts: unknown[]; deletes: string[] };
      careerShare: { share: number | null };
      source: string;
    };
    expect(p.ok).toBe(true);
    expect(p.source).toBe('given');
    expect(p.changeCount).toBe(5);
    expect(p.needsPreview).toBe(true);
    expect(p.created.map((c) => [c.ref, c.localStart])).toEqual([['new:0', '09:15']]);
    expect(p.moved.map((m) => `${m.after.localStart}-${m.after.localEnd}`)).toEqual([
      '11:00-13:00',
      '14:00-15:00',
      '15:00-16:00',
    ]);
    expect(p.deleted.map((d) => d.id)).toEqual([ids.insta]);
    expect(p.apply.deletes).toEqual([ids.insta]);
    expect(p.careerShare.share).not.toBeNull();
    // nothing written
    expect(allBlocks(env)).toEqual(blocks);
    expect(revisions(env)).toEqual(revs);
    expect(changeCount(env)).toBe(log);
    expect(env.emitted.filter((e) => e.event === 'db:changed')).toHaveLength(0);
    expect(env.emitted.filter((e) => e.event === 'plan:proposal')).toHaveLength(1);
  });

  it('propose reports locked and overlap problems without throwing', async () => {
    const ids = await setupFriday();
    const p = expectOk(
      await env.bus.runRaw(
        'propose_schedule',
        fridayProposal(ids, [{ id: ids.iv, startAt: ist(FRI, '15:00'), endAt: ist(FRI, '16:00') }]),
        { actor: 'ai' },
      ),
    ) as { ok: boolean; errors: { code: string; ref: string; confirmable?: boolean }[] };
    expect(p.ok).toBe(false);
    const codes = p.errors.map((e) => e.code);
    expect(codes).toContain('locked');
    expect(codes).toContain('overlap'); // Client work 11–13 runs into the fixed DSA block
    expect(p.errors.find((e) => e.code === 'locked')).toMatchObject({ ref: ids.iv, confirmable: false });
  });

  it('AI apply needs confirmation (confirm: always)', async () => {
    const ids = await setupFriday();
    const r = await env.bus.runRaw('apply_schedule', fridayProposal(ids), { actor: 'ai' });
    expect(r.ok || r.error.code).toBe('confirmation_required');
    const m = await env.bus.runRaw('apply_schedule', fridayProposal(ids), { actor: 'mcp' });
    expect(m.ok || m.error.code).toBe('confirmation_required');
  });

  it('apply: one ai revision with 4 new blocks, 3 superseded, 1 soft-deleted; undo restores (S3-23, S3-24)', async () => {
    const ids = await setupFriday();
    expectOk(
      await env.bus.run('move_block', {
        id: ids.dsa,
        startAt: ist(FRI, '17:00'),
        endAt: ist(FRI, '18:30'),
        confirmLocked: true,
      }),
    );
    const before = allBlocks(env);
    const revsBefore = revisions(env);
    const res = await env.bus.runRaw('apply_schedule', fridayProposal(ids), { actor: 'ai', confirmed: true });
    const out = expectOk(res) as {
      revisionIds: string[];
      created: string[];
      moved: { fromId: string; toId: string }[];
      deleted: string[];
      changeCount: number;
    };
    expect(out.changeCount).toBe(5);
    expect(out.revisionIds).toHaveLength(1);
    const rev = revisions(env).find((r) => r.id === out.revisionIds[0])!;
    expect(rev).toMatchObject({ actor: 'ai', date: FRI, reason: expect.stringContaining('Client work') });
    expect(allBlocks(env).filter((b) => b.revisionId === rev.id)).toHaveLength(4);
    expect(out.moved.map((m) => m.fromId).sort()).toEqual([ids.col, ids.apps, ids.pd].sort());
    for (const m of out.moved) {
      const old = before.find((b) => b.id === m.fromId)!;
      const now = allBlocks(env).find((b) => b.id === m.fromId)!;
      expect(now).toMatchObject({ startAt: old.startAt, endAt: old.endAt, supersededBy: m.toId });
    }
    expect(allBlocks(env).find((b) => b.id === ids.insta)!.deletedAt).not.toBeNull();
    const titles = currentBlocks(env)
      .sort((a, b) => a.startAt.localeCompare(b.startAt))
      .map((b) => b.title);
    expect(titles).toEqual([
      'Interview prep',
      'Technical interview — Zeta',
      'Client work: push notification settings',
      'Send 5 job applications',
      'Personal pricing page',
      'DSA: 4 tree problems',
    ]);
    // one batch, actor ai
    const batch = res.ok ? res.undoToken : undefined;
    expect(batch).toBeTruthy();

    expectOk(await env.bus.run('undo', { batchId: batch }));
    expect(allBlocks(env)).toEqual(before);
    expect(revisions(env)).toEqual(revsBefore);
  });

  it('apply is atomic: one illegal change (protected meeting) aborts everything (S3-26)', async () => {
    const ids = await setupFriday();
    const before = allBlocks(env);
    const log = changeCount(env);
    const r = await env.bus.runRaw(
      'apply_schedule',
      fridayProposal(ids, [{ id: ids.iv, startAt: ist(FRI, '16:00'), endAt: ist(FRI, '17:00') }]),
      { actor: 'ai', confirmed: true },
    );
    expect(r.ok || r.error.code).toBe('locked');
    expect(allBlocks(env)).toEqual(before);
    expect(changeCount(env)).toBe(log);
  });

  it('apply rejects an empty change and a stale id', async () => {
    const ids = await setupFriday();
    const empty = await env.bus.run('apply_schedule', {});
    expect(empty.ok || empty.error.code).toBe('validation_error');
    expectOk(
      await env.bus.run('move_block', { id: ids.pd, startAt: ist(FRI, '18:00'), endAt: ist(FRI, '19:00') }),
    );
    const stale = await env.bus.run('apply_schedule', { deletes: [ids.pd] });
    expect(stale.ok || stale.error.code).toBe('conflict');
  });

  it('a task-linked create inside apply takes the task title', async () => {
    await setupFriday();
    const taskId = insertTask(env, 'Prep: Zeta system design');
    const out = expectOk(
      await env.bus.run('apply_schedule', {
        upserts: [{ taskId, startAt: ist(FRI, '18:00'), endAt: ist(FRI, '19:00') }],
      }),
    );
    expect(currentBlocks(env).find((b) => b.id === out.created[0])).toMatchObject({
      title: 'Prep: Zeta system design',
      taskId,
    });
  });
});

const seed = () =>
  camelizeKeys<{ dayTemplates: unknown[]; projectMap: unknown[] }>(
    JSON.parse(readFileSync(join(__dirname, 'fixtures/templates.json'), 'utf8')),
  );

describe('day templates + project map', () => {
  beforeEach(() => {
    env = createTestEnv({ now: new Date(ist(MON, '07:00')) });
  });

  it('imports templates.json (seed shape, projects by name)', async () => {
    const out = expectOk(await env.bus.run('import_day_templates', seed() as never));
    expect(out).toEqual({ templates: 7, mapEntries: 7, createdProjects: [], skippedWeekdays: [] });
    const tpls = expectOk(await env.bus.run('list_day_templates', {}));
    expect(tpls.map((t) => t.weekday)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    const mon = tpls.find((t) => t.weekday === 1)!;
    expect(mon.blocks).toHaveLength(7);
    expect(mon.blocks[0]).toMatchObject({
      start: '09:00',
      title: 'Job hunt',
      projectId: projectId(env, 'Career'),
    });
    expect(mon.blocks.find((b) => b.focusProjectSlot)?.projectId).toBeNull();
    const map = expectOk(await env.bus.run('list_project_map', {}));
    expect(map.find((m) => m.weekday === 1)?.projectId).toBe(projectId(env, 'Client work'));
    expect(map.find((m) => m.weekday === 6)).toMatchObject({
      projectId: null,
      label: 'Pending deliverables',
    });
    // re-import replaces in place: still one template per weekday, and identical rows write nothing
    const again = await env.bus.run('import_day_templates', seed() as never);
    expect(again.ok && again.changes).toEqual([]);
    expect(expectOk(await env.bus.run('list_day_templates', {}))).toHaveLength(7);
    // one undo removes the import
    expectOk(await env.bus.run('undo', {}));
    expect(expectOk(await env.bus.run('list_day_templates', {}))).toHaveLength(0);
  });

  it('auto-creates unknown projects as business (DECISIONS 23)', async () => {
    const out = expectOk(
      await env.bus.run('import_day_templates', {
        dayTemplates: [
          {
            weekday: 'monday',
            name: 'X',
            blocks: [{ start: '09:00', end: '10:00', title: 'New', project: 'Zeta Labs' }],
          },
        ],
      }),
    );
    expect(out.createdProjects).toEqual(['Zeta Labs']);
  });

  it('set_day_template validates blocks and updates several weekdays at once', async () => {
    const bad = await env.bus.run('set_day_template', {
      weekdays: [1],
      blocks: [
        { start: '09:00', end: '11:00', title: 'A' },
        { start: '10:00', end: '12:00', title: 'B' },
      ],
    });
    expect(bad.ok || bad.error.code).toBe('validation_error');
    const badTime = await env.bus.run('set_day_template', {
      weekdays: [1],
      blocks: [{ start: '9am', end: '11:00', title: 'A' }],
    });
    expect(badTime.ok || badTime.error.code).toBe('validation_error');
    const badDay = await env.bus.runRaw('set_day_template', { weekdays: ['funday'], blocks: [] });
    expect(badDay.ok || badDay.error.code).toBe('validation_error');
    const ok = expectOk(
      await env.bus.run('set_day_template', {
        weekdays: ['tue', 3, 'thursday'],
        name: 'Short day',
        blocks: [
          { start: '14:00', end: '15:00', title: 'Later' },
          { start: '09:00', end: '10:00', title: 'First' },
        ],
      }),
    );
    expect(ok.map((t) => t.weekday)).toEqual([2, 3, 4]);
    expect(ok[0]!.blocks.map((b) => b.title)).toEqual(['First', 'Later']);
    const again = expectOk(
      await env.bus.run('set_day_template', { weekdays: [2], name: 'Renamed', blocks: [] }),
    );
    expect(again[0]!.id).toBe(ok[0]!.id);
    expectOk(await env.bus.run('delete_day_template', { weekday: 2 }));
    expect(expectOk(await env.bus.run('list_day_templates', {})).map((t) => t.weekday)).toEqual([3, 4]);
    const none = await env.bus.run('delete_day_template', { weekday: 2 });
    expect(none.ok || none.error.code).toBe('not_found');
  });

  it('set_project_map sets, replaces and clears weekdays', async () => {
    const be = projectId(env, 'Learning');
    const out = expectOk(await env.bus.run('set_project_map', { weekdays: ['tue', 'thu'], projectId: be }));
    expect(out.map((m) => m.weekday)).toEqual([2, 4]);
    expectOk(await env.bus.run('set_project_map', { weekdays: [2], projectId: null, label: 'Buffer' }));
    expectOk(await env.bus.run('set_project_map', { weekdays: [4] }));
    const map = expectOk(await env.bus.run('list_project_map', {}));
    expect(map.map((m) => [m.weekday, m.projectId, m.label])).toEqual([[2, null, 'Buffer']]);
    const bad = await env.bus.run('set_project_map', { weekdays: [1], projectId: 'nope' });
    expect(bad.ok || bad.error.code).toBe('not_found');
  });
});

describe('Fill my day / Fill my week (DECISIONS 19, 23)', () => {
  beforeEach(async () => {
    env = createTestEnv({ now: new Date(ist(MON, '07:00')) });
    expectOk(await env.bus.run('import_day_templates', seed() as never));
  });

  it('propose_schedule with only a date previews the template fill (read-only)', async () => {
    const log = changeCount(env);
    const p = expectOk(await env.bus.run('propose_schedule', { date: MON }));
    expect(p.source).toBe('template');
    expect(p.created.map((c) => `${c.localStart}-${c.localEnd} ${c.title}`)).toEqual([
      '09:00-12:00 Job hunt',
      '12:00-13:00 Interview prep',
      '13:00-14:00 Break',
      '14:00-15:30 Side project growth',
      '15:30-16:00 Networking & recruiter follow-ups',
      '16:00-18:00 Delivery — Client work',
      '19:00-20:00 Career follow-ups & admin',
    ]);
    expect(p.created.find((c) => c.title.startsWith('Delivery'))?.projectName).toBe('Client work');
    expect(p.created.every((c) => c.templateId)).toBe(true);
    expect(p.careerShare).toMatchObject({ careerMin: 330, workMin: 540, belowTarget: false, warning: null });
    expect(p.template?.days[0]).toMatchObject({
      date: MON,
      templateName: 'Workday',
      focusLabel: 'Client work',
    });
    expect(changeCount(env)).toBe(log);
  });

  it('fills a day through apply_schedule; filling again adds nothing', async () => {
    const p = expectOk(await env.bus.run('propose_schedule', { date: MON }));
    const res = expectOk(await env.bus.run('apply_schedule', p.apply));
    expect(res.created).toHaveLength(7);
    expect(res.revisionIds).toHaveLength(1);
    expect(currentBlocks(env).every((b) => b.templateId)).toBe(true);
    const again = expectOk(await env.bus.run('propose_schedule', { date: MON }));
    expect(again.changeCount).toBe(0);
    expect(again.template?.skipped.every((s) => s.reason === 'already_planned')).toBe(true);
  });

  it('respects existing blocks (a meeting is cut out) and skips the past', async () => {
    env.clock.now = new Date(ist(MON, '10:00'));
    expectOk(
      await env.bus.runRaw(
        'create_block',
        {
          title: 'Call',
          kind: 'meeting',
          protected: true,
          startAt: ist(MON, '14:30'),
          endAt: ist(MON, '15:00'),
          calendarSource: 'google',
        },
        { actor: 'system' },
      ),
    );
    const p = expectOk(await env.bus.run('propose_schedule', { date: MON }));
    const slots = p.created.map((c) => `${c.localStart}-${c.localEnd}`);
    expect(slots.slice(0, 5)).toEqual([
      '10:00-12:00',
      '12:00-13:00',
      '13:00-14:00',
      '14:00-14:30',
      '15:00-15:30',
    ]);
    expect(p.ok).toBe(true);
  });

  it('Fill my week: whole Mon–Sun week, career share vs allocation.career_target', async () => {
    const out = expectOk(await env.bus.run('fill_from_template', { date: '2026-12-16', scope: 'week' }));
    expect(out.revisionIds).toHaveLength(7);
    expect(out.created.length).toBe(7 * 5 + 7 + 1);
    expect(out.careerShare.careerMin).toBe(1950);
    expect(out.careerShare.workMin).toBe(3180 + 45);
    expect(out.careerShare.belowTarget).toBe(false);
    expectOk(await env.bus.run('set_preference', { key: 'allocation.career_target', value: 0.7 }));
    const plan = expectOk(await env.bus.run('propose_schedule', { date: MON }));
    expect(plan.careerShare.belowTarget).toBe(true);
    expect(plan.careerShare.warning).toMatch(/below the 70% target/);
    // one undo removes the whole fill
    expectOk(await env.bus.run('undo', {}));
    expectOk(await env.bus.run('undo', {}));
    expect(currentBlocks(env)).toHaveLength(0);
  });

  it('fill_from_template by the AI needs confirmation', async () => {
    const r = await env.bus.runRaw('fill_from_template', { date: MON }, { actor: 'ai' });
    expect(r.ok || r.error.code).toBe('confirmation_required');
  });

  it('a day without a template is reported, not filled', async () => {
    expectOk(await env.bus.run('delete_day_template', { weekday: 'monday' }));
    const p = expectOk(await env.bus.run('propose_schedule', { date: MON }));
    expect(p.changeCount).toBe(0);
    expect(p.template?.days[0]?.templateId).toBeNull();
  });
});
