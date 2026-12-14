import { describe, expect, it } from 'vitest';
import {
  breaksInPlan,
  careerShare,
  computeRangeMetrics,
  deviationEvents,
  estimateAccuracy,
  goalEffort,
  goalResult,
  planMatch,
  suggestEstimate,
  trackingCoverage,
  untracked,
  weeklyCareerShare,
} from '@core/logic/metrics';
import { localDayRange, localWeekRange } from '@core/logic/time';
import type { GoalIndicator, GoalProgress } from '@core/logic/types';
import { IST, LON, PROJECTS, blk, ck, goal, ist, iv, lon, sess, task } from './helpers';

const DAY = localDayRange('2026-12-14', IST);

const BLOCKS = [
  blk('b1', ist('2026-12-14 09:00'), ist('2026-12-14 11:00'), { title: 'Interview prep', task_id: 't_prep' }),
  blk('b2', ist('2026-12-14 11:00'), ist('2026-12-14 12:00'), {
    title: 'Learning login',
    project_id: 'p_learning',
  }),
  blk('br', ist('2026-12-14 12:00'), ist('2026-12-14 13:00'), { kind: 'break', project_id: null }),
  blk('m1', ist('2026-12-14 14:00'), ist('2026-12-14 15:00'), {
    kind: 'meeting',
    project_id: null,
    protected: true,
  }),
  blk('b3', ist('2026-12-14 15:00'), ist('2026-12-14 17:00'), {
    title: 'Client work dev',
    project_id: 'p_client',
    kind: 'fixed',
  }),
  blk('old', ist('2026-12-14 17:00'), ist('2026-12-14 18:00'), { superseded_by: 'b3' }),
];

const INTERVALS = [
  iv('i1', ist('2026-12-14 09:00'), ist('2026-12-14 10:00'), { source: 'timer', task_id: 't_prep' }),
  iv('i2', ist('2026-12-14 10:00'), ist('2026-12-14 10:20'), { project_id: 'p_learning', checkin_id: 'c1' }),
  iv('i3', ist('2026-12-14 10:20'), ist('2026-12-14 10:25')),
  iv('i4', ist('2026-12-14 11:00'), ist('2026-12-14 11:05')),
  iv('i5', ist('2026-12-14 11:05'), ist('2026-12-14 12:00'), { source: 'timer', project_id: 'p_learning' }),
  iv('i6', ist('2026-12-14 12:00'), ist('2026-12-14 12:30'), {
    project_id: null,
    is_work: false,
    label: 'Lunch',
  }),
  iv('i7', ist('2026-12-14 14:00'), ist('2026-12-14 15:00'), { label: 'Recruiter call' }),
  iv('i8', ist('2026-12-14 15:00'), ist('2026-12-14 15:30'), { project_id: 'p_side' }),
  iv('i9', ist('2026-12-14 15:30'), ist('2026-12-14 15:45'), { project_id: 'p_personal' }),
  iv('i10', ist('2026-12-14 16:30'), ist('2026-12-14 17:00'), { source: 'timer', project_id: 'p_client' }),
  iv('i11', ist('2026-12-14 18:00'), ist('2026-12-14 19:00')),
  iv('s1', ist('2026-12-14 16:00'), ist('2026-12-14 16:30'), {
    source: 'suggested',
    project_id: 'p_client',
  }),
  iv('u1', ist('2026-12-14 15:45'), ist('2026-12-14 16:30'), { source: 'unknown', project_id: null }),
  iv('del', ist('2026-12-14 10:25'), ist('2026-12-14 11:00'), { deleted_at: '2026-12-14T10:00:00Z' }),
];

const CHECKINS = [
  ck('c1', ist('2026-12-14 11:00'), ist('2026-12-14 09:00'), ist('2026-12-14 11:00'), 'answered', {
    raw_text: 'Urgent Learning bug from a customer',
  }),
  ck('c3', ist('2026-12-14 15:30'), ist('2026-12-14 15:00'), ist('2026-12-14 15:30'), 'answered', {
    raw_text: null,
  }),
  ck('c2', ist('2026-12-14 16:00'), ist('2026-12-14 15:00'), ist('2026-12-14 16:00'), 'answered', {
    raw_text: 'Investor call ran over',
  }),
  ck('c4', ist('2026-12-14 17:00'), ist('2026-12-14 15:00'), ist('2026-12-14 17:00'), 'missed', {
    raw_text: 'should be ignored',
  }),
];

describe('tracking coverage / untracked (fixture day, Kolkata)', () => {
  it('coverage = recorded inside planned work ÷ planned work', () => {
    const c = trackingCoverage(DAY, INTERVALS, BLOCKS);
    expect(c.planned_work_minutes).toBe(360);
    expect(c.recorded_in_plan_minutes).toBe(280);
    expect(c.coverage).toBeCloseTo(280 / 360, 10);
    expect(c.evidence.block_ids).toEqual(['b1', 'b2', 'm1', 'b3']);
    expect(c.evidence.interval_ids).not.toContain('i6');
    expect(c.evidence.interval_ids).not.toContain('i11');
    expect(c.evidence.interval_ids).toContain('i7');
  });
  it('untracked = planned − recorded, with ranges and block ids', () => {
    const u = untracked(DAY, INTERVALS, BLOCKS);
    expect(u.untracked_minutes).toBe(80);
    expect(u.ranges).toEqual([
      { start_at: ist('2026-12-14 10:25'), end_at: ist('2026-12-14 11:00'), block_ids: ['b1'] },
      { start_at: ist('2026-12-14 15:45'), end_at: ist('2026-12-14 16:30'), block_ids: ['b3'] },
    ]);
  });
  it('empty data', () => {
    expect(trackingCoverage(DAY, [], []).coverage).toBeNull();
    expect(untracked(DAY, [], []).untracked_minutes).toBe(0);
    expect(trackingCoverage(DAY, [], BLOCKS).coverage).toBe(0);
  });
  it('overlapping planned blocks are not double counted', () => {
    const blocks = [
      blk('a', ist('2026-12-14 09:00'), ist('2026-12-14 11:00')),
      blk('b', ist('2026-12-14 10:00'), ist('2026-12-14 12:00'), { kind: 'meeting' }),
    ];
    expect(trackingCoverage(DAY, [], blocks).planned_work_minutes).toBe(180);
  });
  it('midnight-spanning block and interval are clipped to the day', () => {
    const blocks = [blk('late', ist('2026-12-14 23:00'), ist('2026-12-15 01:00'))];
    const ints = [iv('x', ist('2026-12-14 23:30'), ist('2026-12-15 00:30'))];
    const d1 = trackingCoverage(DAY, ints, blocks);
    expect(d1.planned_work_minutes).toBe(60);
    expect(d1.recorded_in_plan_minutes).toBe(30);
    const d2 = trackingCoverage(localDayRange('2026-12-15', IST), ints, blocks);
    expect(d2.planned_work_minutes).toBe(60);
    expect(d2.recorded_in_plan_minutes).toBe(30);
  });
  it('London spring-forward night: real minutes', () => {
    const day = localDayRange('2026-03-29', LON);
    const blocks = [blk('n', lon('2026-03-29 00:30'), lon('2026-03-29 03:30'))];
    expect(trackingCoverage(day, [], blocks).planned_work_minutes).toBe(120);
  });
});

describe('plan match', () => {
  it('matched ÷ recorded inside judgeable planned blocks', () => {
    const p = planMatch(DAY, INTERVALS, BLOCKS);
    expect(p.recorded_in_plan_minutes).toBe(220);
    expect(p.matched_minutes).toBe(150);
    expect(p.plan_match).toBeCloseTo(150 / 220, 10);
    expect(p.evidence.matched_interval_ids.sort()).toEqual(['i1', 'i10', 'i3', 'i5']);
    expect(p.evidence.mismatched_interval_ids.sort()).toEqual(['i2', 'i4', 'i8', 'i9']);
  });
  it('task match beats project when both sides have a task', () => {
    const blocks = [blk('b', ist('2026-12-14 09:00'), ist('2026-12-14 10:00'), { task_id: 'A' })];
    const ints = [iv('x', ist('2026-12-14 09:00'), ist('2026-12-14 10:00'), { task_id: 'B' })];
    expect(planMatch(DAY, ints, blocks).plan_match).toBe(0);
  });
  it('overlapping blocks: a minute matches if it matches any', () => {
    const blocks = [
      blk('a', ist('2026-12-14 09:00'), ist('2026-12-14 10:00')),
      blk('b', ist('2026-12-14 09:00'), ist('2026-12-14 10:00'), { project_id: 'p_learning' }),
    ];
    const ints = [iv('x', ist('2026-12-14 09:00'), ist('2026-12-14 10:00'), { project_id: 'p_learning' })];
    expect(planMatch(DAY, ints, blocks).plan_match).toBe(1);
  });
  it('empty → null', () => {
    expect(planMatch(DAY, [], []).plan_match).toBeNull();
  });
});

describe('deviation events', () => {
  it('lists contiguous ≥10 min mismatches with reasons from check-ins', () => {
    const d = deviationEvents(DAY, INTERVALS, BLOCKS, CHECKINS);
    expect(d).toHaveLength(2);
    expect(d[0]).toMatchObject({
      start_at: ist('2026-12-14 10:00'),
      end_at: ist('2026-12-14 10:20'),
      minutes: 20,
      block_id: 'b1',
      planned: { title: 'Interview prep', task_id: 't_prep' },
      interval_ids: ['i2'],
      reason: 'Urgent Learning bug from a customer',
      checkin_id: 'c1',
    });
    expect(d[1]).toMatchObject({
      start_at: ist('2026-12-14 15:00'),
      end_at: ist('2026-12-14 15:45'),
      minutes: 45,
      block_id: 'b3',
      interval_ids: ['i8', 'i9'],
      reason: 'Investor call ran over',
      checkin_id: 'c2',
    });
    expect(d[1]!.recorded).toEqual([
      { project_id: 'p_side', task_id: null, label: null, minutes: 30 },
      { project_id: 'p_personal', task_id: null, label: null, minutes: 15 },
    ]);
  });
  it('a 5-minute mismatch is not an event; threshold is configurable', () => {
    expect(deviationEvents(DAY, INTERVALS, BLOCKS, CHECKINS).some((e) => e.block_id === 'b2')).toBe(false);
    expect(deviationEvents(DAY, INTERVALS, BLOCKS, CHECKINS, 5).some((e) => e.block_id === 'b2')).toBe(true);
  });
  it('no check-ins → reason null', () => {
    expect(deviationEvents(DAY, INTERVALS, BLOCKS)[1]!.reason).toBeNull();
  });
  it('a gap breaks contiguity', () => {
    const blocks = [blk('b', ist('2026-12-14 09:00'), ist('2026-12-14 11:00'))];
    const ints = [
      iv('a', ist('2026-12-14 09:00'), ist('2026-12-14 09:08'), { project_id: 'p_side' }),
      iv('b', ist('2026-12-14 09:10'), ist('2026-12-14 09:18'), { project_id: 'p_side' }),
    ];
    expect(deviationEvents(DAY, ints, blocks)).toEqual([]);
  });
  it('recorded time outside planned blocks is never a deviation', () => {
    expect(
      deviationEvents(
        DAY,
        [iv('x', ist('2026-12-14 20:00'), ist('2026-12-14 21:00'), { project_id: 'p_side' })],
        BLOCKS,
      ),
    ).toEqual([]);
  });
});

describe('career share', () => {
  it('career ÷ all recorded work minutes, timer+confirmed, is_work only', () => {
    const c = careerShare(DAY, INTERVALS, PROJECTS);
    expect(c.career_minutes).toBe(190);
    expect(c.business_minutes).toBe(150);
    expect(c.unassigned_minutes).toBe(0);
    expect(c.career_share).toBeCloseTo(190 / 340, 10);
    expect(c.target_career_share).toBe(0.6);
    expect(c.delta_from_target).toBeCloseTo(190 / 340 - 0.6, 10);
    expect(c.evidence.career_interval_ids).toEqual(['i1', 'i3', 'i4', 'i7', 'i11']);
  });
  it('unknown project counts in the denominator as unassigned', () => {
    const c = careerShare(
      DAY,
      [
        iv('x', ist('2026-12-14 09:00'), ist('2026-12-14 10:00'), { project_id: 'ghost' }),
        iv('y', ist('2026-12-14 10:00'), ist('2026-12-14 11:00')),
      ],
      PROJECTS,
    );
    expect(c.unassigned_minutes).toBe(60);
    expect(c.career_share).toBe(0.5);
  });
  it('empty → null', () => {
    expect(careerShare(DAY, [], PROJECTS).career_share).toBeNull();
  });
  it('weekly: interval spanning Sunday→Monday midnight is split between weeks', () => {
    const ints = [iv('x', ist('2026-12-13 23:00'), ist('2026-12-14 01:00'))];
    expect(weeklyCareerShare(ist('2026-12-16 12:00'), IST, ints, PROJECTS).career_minutes).toBe(60);
    expect(weeklyCareerShare(ist('2026-12-10 12:00'), IST, ints, PROJECTS).career_minutes).toBe(60);
  });
  it('weekly in London across the autumn DST change counts real minutes', () => {
    const ints = [iv('x', lon('2026-10-25 00:00'), lon('2026-10-25 03:00'))];
    const r = weeklyCareerShare(lon('2026-10-22 12:00'), LON, ints, PROJECTS);
    expect(r.career_minutes).toBe(240);
  });
});

describe('goal effort', () => {
  const WEEK = localWeekRange(ist('2026-12-14 12:00'), IST);
  const tasks = [task('t_prep', { goal_id: 'g1' }), task('t_other', { goal_id: 'g2' })];
  it('via task + via project, excluding tasks linked to other goals', () => {
    const ints = [
      ...INTERVALS,
      iv('o', ist('2026-12-15 09:00'), ist('2026-12-15 09:30'), { task_id: 't_other' }),
    ];
    const g = goalEffort(goal('g1', { weekly_commit_minutes: 600 }), WEEK, ints, tasks);
    expect(g.minutes).toBe(190);
    expect(g.ratio).toBeCloseTo(190 / 600, 10);
    expect(g.evidence.via_task_interval_ids).toEqual(['i1']);
    expect(g.evidence.via_project_interval_ids).toEqual(['i3', 'i4', 'i7', 'i11']);
  });
  it('task-linked effort counts even from another project', () => {
    const ints = [
      iv('x', ist('2026-12-14 09:00'), ist('2026-12-14 09:30'), {
        project_id: 'p_learning',
        task_id: 't_prep',
      }),
    ];
    expect(goalEffort(goal('g1'), WEEK, ints, tasks).minutes).toBe(30);
  });
  it('no commit → ratio null; empty data → 0', () => {
    const g = goalEffort(goal('g1', { weekly_commit_minutes: null }), WEEK, [], []);
    expect(g).toMatchObject({ minutes: 0, ratio: null });
  });
});

describe('goal result', () => {
  const WEEK = localWeekRange(ist('2026-12-14 12:00'), IST);
  const indicators: GoalIndicator[] = [
    { id: 'ind_apps', goal_id: 'g_job', name: 'Applications', weekly_target: 10 },
  ];
  const progress: GoalProgress[] = [
    { id: 'pr1', goal_id: 'g_job', date: '2026-12-14', value_delta: 3, indicator_id: 'ind_apps' },
    { id: 'pr2', goal_id: 'g_job', date: '2026-12-20', value_delta: 2, indicator_id: 'ind_apps' },
    { id: 'pr3', goal_id: 'g_job', date: '2026-12-21', value_delta: 5, indicator_id: 'ind_apps' }, // next week
    { id: 'pr4', goal_id: 'g_side', date: '2026-12-14', value_delta: 4 },
    { id: 'pr5', goal_id: 'g_side', date: '2026-12-15', value_delta: 6 },
  ];
  it('binary: done flag + leading indicators for the week', () => {
    const r = goalResult(
      goal('g_job', { kind: 'binary', status: 'active' }),
      progress,
      indicators,
      WEEK,
      IST,
    );
    expect(r.done).toBe(false);
    expect(r.indicators).toEqual([
      {
        indicator_id: 'ind_apps',
        name: 'Applications',
        weekly_target: 10,
        actual: 5,
        ratio: 0.5,
        progress_ids: ['pr1', 'pr2'],
      },
    ]);
    expect(
      goalResult(goal('g_job', { kind: 'binary', status: 'done' }), progress, indicators, WEEK, IST).done,
    ).toBe(true);
  });
  it('numeric: current/target using current_value', () => {
    const r = goalResult(goal('g_side', { target_value: 60, current_value: 15 }), progress, [], WEEK, IST);
    expect(r).toMatchObject({ current: 15, target: 60, ratio: 0.25, done: false });
  });
  it('numeric: falls back to Σ progress when current_value is null', () => {
    const r = goalResult(goal('g_side', { target_value: 10, current_value: null }), progress, [], WEEK, IST);
    expect(r).toMatchObject({ current: 10, ratio: 1, done: true });
    expect(r.evidence.progress_ids).toEqual(['pr4', 'pr5']);
  });
  it('numeric without target → ratio null', () => {
    expect(goalResult(goal('g', { target_value: null }), [], [], WEEK, IST).ratio).toBeNull();
  });
});

describe('estimate accuracy', () => {
  const mk = (n: number, project: string, est: number, actualMin: number) => {
    const tasks = [];
    const sessions = [];
    for (let k = 0; k < n; k++) {
      const id = `${project}_${k}`;
      tasks.push(task(id, { project_id: project, status: 'done', estimate_min: est }));
      const start = Date.parse('2026-12-01T04:00:00Z') + k * 86_400_000;
      sessions.push(
        sess(`s_${id}`, new Date(start).toISOString(), new Date(start + actualMin * 60_000).toISOString(), {
          task_id: id,
          project_id: project,
        }),
      );
    }
    return { tasks, sessions };
  };
  it('hidden until 5 comparable completed tasks', () => {
    const { tasks, sessions } = mk(4, 'p_learning', 60, 90);
    const [r] = estimateAccuracy(tasks, sessions);
    expect(r).toMatchObject({ project_id: 'p_learning', samples: 4, available: false, ratio: null });
  });
  it('ratio = Σ actual ÷ Σ estimate once available, per project', () => {
    const a = mk(5, 'p_learning', 60, 90);
    const b = mk(6, 'p_client', 30, 30);
    const res = estimateAccuracy([...a.tasks, ...b.tasks], [...a.sessions, ...b.sessions]);
    expect(res.find((r) => r.project_id === 'p_learning')).toMatchObject({
      samples: 5,
      available: true,
      ratio: 1.5,
      median_ratio: 1.5,
    });
    expect(res.find((r) => r.project_id === 'p_client')).toMatchObject({ samples: 6, ratio: 1 });
  });
  it('excludes not-done, no-estimate, no-session and running sessions; subtracts pauses', () => {
    const a = mk(5, 'p_learning', 60, 90);
    a.sessions[0] = { ...a.sessions[0]!, paused_ms: 30 * 60_000 }; // 60 actual
    const extra = [
      task('open', { project_id: 'p_learning', status: 'doing', estimate_min: 60 }),
      task('noest', { project_id: 'p_learning', status: 'done', estimate_min: null }),
      task('nosess', { project_id: 'p_learning', status: 'done', estimate_min: 60 }),
      task('running', { project_id: 'p_learning', status: 'done', estimate_min: 60 }),
    ];
    const runs = [sess('r', '2026-12-10T04:00:00Z', null, { task_id: 'running' })];
    const [r] = estimateAccuracy([...a.tasks, ...extra], [...a.sessions, ...runs]);
    expect(r!.samples).toBe(5);
    expect(r!.total_actual_minutes).toBe(60 + 4 * 90);
    expect(r!.ratio).toBeCloseTo(420 / 300, 10);
    expect(r!.median_ratio).toBe(1.5);
  });
  it('empty → []', () => {
    expect(estimateAccuracy([], [])).toEqual([]);
  });
  it('suggestEstimate rounds to 5 and needs availability', () => {
    const a = mk(5, 'p_learning', 60, 90);
    const [r] = estimateAccuracy(a.tasks, a.sessions);
    expect(suggestEstimate(40, r)).toBe(60);
    expect(suggestEstimate(40, null)).toBeNull();
    expect(suggestEstimate(1, r)).toBe(5);
  });
});

describe('computeRangeMetrics', () => {
  it('bundles everything', () => {
    const m = computeRangeMetrics(DAY, {
      intervals: INTERVALS,
      blocks: BLOCKS,
      checkins: CHECKINS,
      projects: PROJECTS,
    });
    expect(m.coverage.coverage).toBeCloseTo(280 / 360);
    expect(m.untracked.untracked_minutes).toBe(80);
    expect(m.deviations).toHaveLength(2);
    expect(m.career_share.total_work_minutes).toBe(340);
  });
});

describe('breaks in planned time (DECISIONS §25, golden week Wed / Sat)', () => {
  const W = (t: string) => ist(`2026-12-09 ${t}`);
  const WED = localDayRange('2026-12-09', IST);
  const wedBlocks = [
    blk('apps', W('09:00'), W('10:00'), { task_id: 'app2' }),
    blk('bes', W('10:00'), W('12:00'), { project_id: 'p_learning', task_id: 'bes2' }),
    blk('ast', W('12:00'), W('13:00'), { project_id: 'p_side', task_id: 'ast3' }),
    blk('lunch', W('13:00'), W('13:30'), { kind: 'break', project_id: null }),
    blk('contest', W('13:30'), W('15:30'), { kind: 'fixed', task_id: 'dsa3' }),
    blk('sprint', W('15:30'), W('16:30'), { kind: 'meeting', project_id: 'p_client', protected: true }),
    blk('poc', W('16:30'), W('18:30'), { project_id: 'p_personal', task_id: 'poc3' }),
  ];
  const wedIntervals = [
    iv('poc2', W('00:00'), W('00:30'), { source: 'timer', project_id: 'p_personal', task_id: 'poc2' }),
    iv('t_app2', W('09:00'), W('10:00'), { source: 'timer', task_id: 'app2' }),
    iv('t_bes2', W('10:00'), W('11:10'), { source: 'timer', project_id: 'p_learning', task_id: 'bes2' }),
    iv('c_bes2', W('11:10'), W('12:00'), { project_id: 'p_learning', task_id: 'bes2' }),
    iv('nw_lunch', W('12:00'), W('12:45'), { project_id: null, is_work: false, label: 'Lunch' }),
    iv('u', W('12:45'), W('13:10'), { source: 'unknown', project_id: null }),
    iv('t_dsa3', W('13:30'), W('15:30'), { source: 'timer', task_id: 'dsa3' }),
    iv('c_col', W('15:30'), W('16:30'), { project_id: 'p_client' }),
    iv('t_poc3', W('16:30'), W('18:00'), { source: 'timer', project_id: 'p_personal', task_id: 'poc3' }),
    iv('s_poc', W('18:00'), W('18:30'), { source: 'suggested', project_id: 'p_personal' }),
  ];

  it('Wed: in-plan work 450, breaks 45, untracked 45, plan match 100 %, no deviation; break ran over by 15', () => {
    const m = computeRangeMetrics(WED, { intervals: wedIntervals, blocks: wedBlocks, projects: PROJECTS });
    expect(m.coverage).toMatchObject({
      planned_work_minutes: 540,
      recorded_in_plan_minutes: 450,
      breaks_in_plan_minutes: 45,
    });
    expect(m.coverage.coverage).toBeCloseTo(450 / 540, 10);
    expect(m.untracked).toMatchObject({ untracked_minutes: 45, breaks_in_plan_minutes: 45 });
    expect(m.plan_match).toMatchObject({
      recorded_in_plan_minutes: 450,
      matched_minutes: 450,
      plan_match: 1,
    });
    expect(m.deviations).toEqual([]);
    expect(m.breaks).toMatchObject({
      breaks_in_plan_minutes: 45,
      planned_break_minutes: 30,
      recorded_break_minutes: 45,
      overrun_minutes: 15,
      ran_over_minutes: 15,
      evidence: { interval_ids: ['nw_lunch'], break_block_ids: ['lunch'], work_block_ids: ['ast'] },
    });
  });

  it('Sat: in-plan work 145, breaks 20, untracked 75, plan match 100 %; no planned break → ran over by 20', () => {
    const S = (t: string) => ist(`2026-12-12 ${t}`);
    const SAT = localDayRange('2026-12-12', IST);
    const blocks = [
      blk('poc', S('10:00'), S('12:00'), { project_id: 'p_personal', task_id: 'poc5' }),
      blk('apps', S('12:00'), S('13:00'), { task_id: 'app4' }),
      blk('ast', S('13:00'), S('14:00'), { project_id: 'p_side', task_id: 'ast6' }),
    ];
    const ints = [
      iv('nw_morning', S('09:00'), S('10:00'), { project_id: null, is_work: false }),
      iv('t1', S('10:00'), S('11:00'), { source: 'timer', project_id: 'p_personal', task_id: 'poc5' }),
      iv('nw_break', S('11:00'), S('11:20'), { project_id: null, is_work: false }),
      iv('t2', S('11:20'), S('12:00'), { source: 'timer', project_id: 'p_personal', task_id: 'poc5' }),
      iv('c_app4', S('12:00'), S('12:45'), { task_id: 'app4' }),
      iv('s_ast', S('13:00'), S('13:50'), { source: 'suggested', project_id: 'p_side' }),
    ];
    const m = computeRangeMetrics(SAT, { intervals: ints, blocks, projects: PROJECTS });
    expect(m.coverage).toMatchObject({ recorded_in_plan_minutes: 145, breaks_in_plan_minutes: 20 });
    expect(m.untracked.untracked_minutes).toBe(75);
    expect(m.plan_match.plan_match).toBe(1);
    expect(m.deviations).toEqual([]);
    expect(m.breaks).toMatchObject({
      breaks_in_plan_minutes: 20,
      planned_break_minutes: 0,
      ran_over_minutes: 20,
    });
  });

  it('a break taken inside the planned break block is not an overrun; a 10-min overrun is not flagged', () => {
    const D = (t: string) => ist(`2026-12-14 ${t}`);
    const blocks = [
      blk('am', D('09:00'), D('13:00')),
      blk('br', D('13:00'), D('14:00'), { kind: 'break', project_id: null }),
      blk('pm', D('14:00'), D('18:00')),
    ];
    const onTime = [iv('l', D('13:00'), D('14:00'), { project_id: null, is_work: false })];
    expect(breaksInPlan(DAY, onTime, blocks)).toMatchObject({
      breaks_in_plan_minutes: 0,
      recorded_break_minutes: 60,
      ran_over_minutes: null,
    });
    const tenOver = [iv('l', D('13:00'), D('14:10'), { project_id: null, is_work: false })];
    expect(breaksInPlan(DAY, tenOver, blocks)).toMatchObject({
      breaks_in_plan_minutes: 10,
      overrun_minutes: 10,
    });
    expect(breaksInPlan(DAY, tenOver, blocks).ran_over_minutes).toBeNull();
    const longLunch = [iv('l', D('13:00'), D('14:45'), { project_id: null, is_work: false })];
    expect(breaksInPlan(DAY, longLunch, blocks).ran_over_minutes).toBe(45);
    // the overrun is a break, not untracked and not a deviation
    expect(untracked(DAY, longLunch, blocks)).toMatchObject({ breaks_in_plan_minutes: 45 });
    expect(deviationEvents(DAY, longLunch, blocks)).toEqual([]);
  });
});
