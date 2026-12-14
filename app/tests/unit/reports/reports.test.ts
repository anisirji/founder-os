/**
 * Report commands on the QA golden week (tests/fixtures, copied from worktree/qa).
 * The numbers follow the logic library (DECISIONS §15). Where it reads the spec differently from the QA
 * fixture, the logic value is asserted and the QA value is listed in KNOWN_QA_DIFFERENCES below.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { reviews } from '@core/db/schema';
import { setNarrator } from '@core/reports/narration';
import { expectOk, type TestEnv } from '../../helpers/db';
import { connectEnv } from '../connect/stubs';
import { EXPECTED, loadGoldenWeek } from './goldenWeek';

let env: TestEnv;
afterEach(() => env?.close());

function golden() {
  env = connectEnv({ seed: false, now: new Date('2026-12-14T03:30:00.000Z') });
  loadGoldenWeek(env.sqlite);
  return env;
}

/**
 * DECISIONS §25: non-work time inside planned work ("breaks in planned time") is excluded from coverage, plan match
 * and deviations, and is not untracked. So everything matches the QA fixture except untracked, which splits into
 * breaks + untracked on Wed (lunch 12:00–12:45 inside the Side project block) and Sat (break 11:00–11:20).
 */
const KNOWN_QA_DIFFERENCES: Record<string, Record<string, [qa: number, logic: number]>> = {
  week: { untracked_min: [290, 225] },
  '2026-12-09': { untracked_min: [90, 45] },
  '2026-12-12': { untracked_min: [95, 75] },
};

type Exp = Record<string, unknown> & {
  tracking_coverage: { pct: number } | null;
  plan_match: { pct: number } | null;
  career_share: { num: number; den: number; pct: number } | null;
  deviation_events: unknown[] | { count: number; total_min: number };
};

function compare(key: string, m: Record<string, unknown>, e: Exp) {
  const diffs = KNOWN_QA_DIFFERENCES[key] ?? {};
  const actual: Record<string, number | null> = {
    planned_work_min: m.planned_work_min as number,
    recorded_in_plan_min: m.recorded_in_plan_min as number,
    untracked_min: m.untracked_min as number,
    recorded_work_min: m.recorded_work_min as number,
    unplanned_work_min: m.unplanned_work_min as number,
    career_min: m.career_min as number,
    business_min: m.business_min as number,
    matched_min: m.matched_min as number,
    'tracking_coverage.pct': (m.tracking_coverage as { pct: number } | null)?.pct ?? null,
    'plan_match.pct': (m.plan_match as { pct: number } | null)?.pct ?? null,
    'career_share.pct': (m.career_share as { pct: number } | null)?.pct ?? null,
    deviation_count: m.deviation_count as number,
  };
  const devs = e.deviation_events;
  const expected: Record<string, number | null> = {
    planned_work_min: e.planned_work_min as number,
    recorded_in_plan_min: e.recorded_in_plan_min as number,
    untracked_min: e.untracked_min as number,
    recorded_work_min: e.recorded_work_min as number,
    unplanned_work_min: e.unplanned_work_min as number,
    career_min: e.career_min as number,
    business_min: e.business_min as number,
    matched_min: e.matched_min as number,
    'tracking_coverage.pct': e.tracking_coverage?.pct ?? null,
    'plan_match.pct': e.plan_match?.pct ?? null,
    'career_share.pct': e.career_share?.pct ?? null,
    deviation_count: Array.isArray(devs) ? devs.length : devs.count,
  };
  for (const [k, v] of Object.entries(expected)) {
    const known = diffs[k];
    if (known) {
      expect(v, `${key} ${k} (QA)`).toBe(known[0]);
      expect(actual[k], `${key} ${k} (logic)`).toBe(known[1]);
    } else expect(actual[k], `${key} ${k}`).toBe(v);
  }
}

describe('get_time_report / get_week_review on the golden week', () => {
  it('weekly numbers match the QA week except the listed logic interpretations', async () => {
    golden();
    const r = expectOk(await env.bus.run('get_week_review', { start: '2026-12-09' }));
    expect(r.start).toBe('2026-12-07');
    expect(r.end).toBe('2026-12-13');
    compare('week', r.metrics, EXPECTED.weekly);
    expect(r.metrics.career_share).toMatchObject({ num: 980, den: 2655, pct: 36.91 });
    expect(r.metrics.meets_career_target).toBe(false);
    expect(r.metrics.planned_career_share?.pct).toBe(40.54);
    expect(r.report.recorded_by_project).toEqual(EXPECTED.weekly.recorded_by_project);
    expect(r.report.planned_by_project).toEqual(EXPECTED.weekly.planned_by_project);
    expect(r.metrics.deviation_min).toBe(110);
    // the four QA deviations are all present, with their check-in reasons
    for (const d of Object.values<{
      deviation_events: { planned_block_id: string; minutes: number; reason_checkin_id: string }[];
    }>(EXPECTED.daily).flatMap((x) => x.deviation_events)) {
      const hit = r.report.deviations.find((x) => x.block_id === d.planned_block_id)!;
      expect(hit.minutes).toBe(d.minutes);
      expect(hit.checkin_id).toBe(d.reason_checkin_id);
      expect(hit.reason).toBeTruthy();
    }
    // previous-week rows never count, Sunday is null not 0
    const sun = r.report.days.find((d) => d.date === '2026-12-13')!;
    expect(sun.metrics.tracking_coverage).toBeNull();
    expect(sun.metrics.career_share).toBeNull();
  });

  it('daily reports match QA per day except the listed ones', async () => {
    golden();
    for (const [date, e] of Object.entries<Exp>(EXPECTED.daily)) {
      const r = expectOk(await env.bus.run('get_time_report', { period: 'day', date }));
      expect(r.days).toHaveLength(1);
      compare(date, r.metrics, e);
      expect(r.recorded_by_project, date).toEqual(e.recorded_by_project);
      expect(r.planned_by_project, date).toEqual(e.planned_by_project);
    }
  });

  it('goal effort vs result, allocation and estimate accuracy', async () => {
    golden();
    const r = expectOk(await env.bus.run('get_week_review', { start: '2026-12-07' }));
    const goals = Object.fromEntries(r.goals.map((g) => [g.goal_id, g]));
    expect(Object.keys(goals).sort()).toEqual(['gol_ast', 'gol_bes', 'gol_col', 'gol_dsa', 'gol_job']);
    for (const [id, g] of Object.entries<{ minutes: number; weekly_commit_minutes: number }>(
      EXPECTED.weekly.goal_effort,
    )) {
      expect(goals[id]!.effort_min, id).toBe(g.minutes);
      expect(goals[id]!.weekly_commit_minutes, id).toBe(g.weekly_commit_minutes);
    }
    expect(goals.gol_dsa!.result).toMatchObject({ current: 56, target: 150 });
    expect(goals.gol_job!.result.indicators.map((i) => [i.name, i.actual])).toEqual([
      ['Applications', 12],
      ['Mock interviews', 2],
    ]);
    expect(goals.gol_col!.result.indicators[0]!.actual).toBe(3);
    const est = Object.fromEntries(r.estimates.map((e) => [e.project_id, e]));
    expect(est.prj_client).toMatchObject({ samples: 5, available: true });
    expect(est.prj_client!.ratio!.toFixed(4)).toBe('0.9565');
    expect(est.prj_career!.samples).toBe(8);
    expect(est.prj_learning!.available).toBe(false);
    expect(r.allocation).toHaveLength(4);
    expect(r.allocation.at(-1)).toMatchObject({ week_start: '2026-12-07', career_minutes: 980 });
  });

  it('suggests one change that applies through set_preference and undoes', async () => {
    golden();
    const r = expectOk(await env.bus.run('get_week_review', { start: '2026-12-07' }));
    expect(r.suggestion?.id).toBe('career-share');
    expect(r.suggestion?.command?.name).toBe('set_preference');
    expect(r.suggestion!.evidence.length).toBeGreaterThan(0);
    const applied = await env.bus.runRaw('set_preference', r.suggestion!.command!.input);
    expect(applied.ok).toBe(true);
    expectOk(await env.bus.run('undo', {}));
  });

  it('validates input', async () => {
    golden();
    expect((await env.bus.run('get_time_report', { period: 'day', date: '12/07/2026' })).ok).toBe(false);
    expect((await env.bus.run('get_week_review', { start: 'x' } as never)).ok).toBe(false);
    const today = expectOk(await env.bus.run('get_time_report', {}));
    expect(today.start).toBe('2026-12-14');
    const wk = expectOk(await env.bus.run('get_time_report', { period: 'week', date: '2026-12-10' }));
    expect(wk.start).toBe('2026-12-07');
    expect(wk.days).toHaveLength(7);
  });

  it('goal report with history', async () => {
    golden();
    const r = expectOk(await env.bus.run('get_goal_report', { weekStart: '2026-12-08', weeks: 2 }));
    expect(r.week_start).toBe('2026-12-07');
    const col = r.goals.find((g) => g.goal_id === 'gol_col')!;
    expect(col.history.map((h) => h.week_start)).toEqual(['2026-11-30', '2026-12-07']);
    expect(col.history[1]!.effort_min).toBe(550);
    expect(col.history[0]!.effort_min).toBe(165); // previous week (Fri 2026-12-04)
    const one = expectOk(
      await env.bus.run('get_goal_report', { goalId: 'gol_pd_beta', weekStart: '2026-12-07' }),
    );
    expect(one.goals).toHaveLength(1);
  });
});

describe('save_review', () => {
  it('stores narration with evidence; regenerating keeps the metrics; max 5 claims', async () => {
    golden();
    const claims = [
      {
        text: 'Career was 37% of recorded work.',
        evidence: [{ type: 'interval' as const, id: 'act_mon_dsa' }],
      },
      { text: 'Coverage stayed high.', evidence: [] },
    ];
    const saved = expectOk(await env.bus.run('save_review', { period: 'week', start: '2026-12-07', claims }));
    expect(saved.claims).toHaveLength(2);
    expect(saved.claims[0]!.evidence).toEqual([{ type: 'interval', id: 'act_mon_dsa' }]);
    const row1 = env.db.select().from(reviews).get()!;
    expect((row1.metrics as { values: { career_min: number } }).values.career_min).toBe(980);
    expectOk(
      await env.bus.run('save_review', {
        period: 'week',
        start: '2026-12-07',
        claims: [{ text: 'Again.', evidence: [] }],
      }),
    );
    const rows = env.db.select().from(reviews).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.metrics).toEqual(row1.metrics);
    expect(rows[0]!.aiText).toBe('Again.');
    const review = expectOk(await env.bus.run('get_week_review', { start: '2026-12-07' }));
    expect(review.review?.claims[0]?.text).toBe('Again.');
    const six = Array.from({ length: 6 }, (_, i) => ({ text: `c${i}`, evidence: [] }));
    expect((await env.bus.run('save_review', { period: 'week', start: '2026-12-07', claims: six })).ok).toBe(
      false,
    );
    expectOk(await env.bus.run('undo', {}));
    expect(env.db.select().from(reviews).get()!.aiText).toContain('Career was');
  });
});

describe('search_history', () => {
  it('finds tasks, check-in text and reviews, and follows edits and deletes', async () => {
    golden();
    let res = expectOk(await env.bus.run('search_history', { query: 'OTP' }));
    expect(res.hits.some((h) => h.ref_type === 'task')).toBe(true);
    res = expectOk(await env.bus.run('search_history', { query: 'recruiter', types: ['checkin'] }));
    expect(res.hits.length).toBeGreaterThan(0);
    expect(res.hits.every((h) => h.ref_type === 'checkin')).toBe(true);
    expectOk(
      await env.bus.run('save_review', {
        period: 'week',
        start: '2026-12-07',
        claims: [{ text: 'Zebra week.', evidence: [] }],
      }),
    );
    res = expectOk(await env.bus.run('search_history', { query: 'zebra' }));
    expect(res.hits.map((h) => h.ref_type)).toEqual(['review']);
    const t = expectOk(await env.bus.runRaw('create_task', { title: 'Quokka research' })) as { id: string };
    expect(expectOk(await env.bus.run('search_history', { query: 'quokka' })).hits[0]?.ref_id).toBe(t.id);
    expectOk(await env.bus.run('undo', {}));
    expect(expectOk(await env.bus.run('search_history', { query: 'quokka' })).hits).toHaveLength(0);
    expect((await env.bus.run('search_history', { query: '  ' })).ok).toBe(false);
  });
});

describe('narrate_review', () => {
  it('builds typed evidence, maps claims and an Apply command, and needs a key otherwise', async () => {
    golden();
    const res = await env.bus.run('narrate_review', { period: 'week', start: '2026-12-07' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('needs_key');
    let seen: string[] = [];
    setNarrator(async (_db, facts, allowed) => {
      seen = facts.evidence.map((e) => e.id);
      expect(allowed).toEqual(['set_preference']);
      return {
        summary: [
          {
            text: 'Thursday afternoon went to Side project.',
            evidence_ids: ['block:blk_thu_sd', 'checkin:chk_thu_18'],
          },
          { text: 'Career share was 37%.', evidence_ids: ['metric:career_share'] },
        ],
        suggestion: {
          text: 'Check in every 30 minutes.',
          evidence_ids: ['metric:coverage'],
          action: { command: 'set_preference', input_json: '{"key":"checkin.cadence_minutes","value":30}' },
        },
      };
    });
    try {
      const out = expectOk(await env.bus.run('narrate_review', { period: 'week', start: '2026-12-09' }));
      expect(seen).toContain('goal:gol_job');
      expect(seen).toContain('checkin:chk_thu_18');
      expect(out.claims[0]!.evidence).toEqual([
        { type: 'block', id: 'blk_thu_sd' },
        { type: 'checkin', id: 'chk_thu_18' },
      ]);
      expect(out.claims[1]!.evidence).toEqual([]);
      expect(out.suggestion?.command).toEqual({
        name: 'set_preference',
        input: { key: 'checkin.cadence_minutes', value: 30 },
      });
    } finally {
      setNarrator(null);
    }
  });
});
