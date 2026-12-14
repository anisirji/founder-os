import { describe, expect, it } from 'vitest';
import { rankTasks, scoreFromTerms, scoreTask, scoreTerms, suggestNextAction } from '@core/logic/nextAction';
import { goal, ist, task } from './helpers';

const NOW = ist('2026-12-14 12:00');
const base = { now: NOW };

describe('score terms', () => {
  it('deadline urgency: none / overdue / 24h / beyond horizon', () => {
    expect(scoreTerms(task('a'), base).deadline_urgency).toBe(0);
    expect(scoreTerms(task('a', { due_at: ist('2026-12-14 11:00') }), base).deadline_urgency).toBe(1);
    expect(scoreTerms(task('a', { due_at: ist('2026-12-15 12:00') }), base).deadline_urgency).toBeCloseTo(
      1 - 24 / 168,
      10,
    );
    expect(scoreTerms(task('a', { due_at: ist('2026-12-30 12:00') }), base).deadline_urgency).toBe(0);
    expect(
      scoreTerms(task('a', { due_at: ist('2026-12-15 12:00') }), { ...base, horizonDays: 2 })
        .deadline_urgency,
    ).toBe(0.5);
  });
  it('goal weight: none, unknown effort, behind, met, inactive goal', () => {
    const goals = [goal('g', { weekly_commit_minutes: 600 }), goal('paused', { status: 'paused' })];
    expect(scoreTerms(task('a'), { ...base, goals }).goal_weight).toBe(0);
    expect(scoreTerms(task('a', { goal_id: 'g' }), { ...base, goals }).goal_weight).toBe(0.75);
    expect(
      scoreTerms(task('a', { goal_id: 'g' }), { ...base, goals, goalEffortMinutes: { g: 0 } }).goal_weight,
    ).toBe(1);
    expect(
      scoreTerms(task('a', { goal_id: 'g' }), { ...base, goals, goalEffortMinutes: { g: 300 } }).goal_weight,
    ).toBe(0.75);
    expect(
      scoreTerms(task('a', { goal_id: 'g' }), { ...base, goals, goalEffortMinutes: { g: 900 } }).goal_weight,
    ).toBe(0.5);
    expect(scoreTerms(task('a', { goal_id: 'paused' }), { ...base, goals }).goal_weight).toBe(0);
    expect(scoreTerms(task('a', { goal_id: 'missing' }), { ...base, goals }).goal_weight).toBe(0);
  });
  it('fits free time', () => {
    expect(scoreTerms(task('a', { estimate_min: 30 }), { ...base, freeMinutes: 45 }).fits_free_time).toBe(1);
    expect(scoreTerms(task('a', { estimate_min: 90 }), { ...base, freeMinutes: 45 }).fits_free_time).toBe(0);
    expect(scoreTerms(task('a'), { ...base, freeMinutes: 45 }).fits_free_time).toBe(0.5);
    expect(scoreTerms(task('a', { estimate_min: 30 }), base).fits_free_time).toBe(0.5);
  });
  it('age normalised over 14 days', () => {
    expect(scoreTerms(task('a', { created_at: ist('2026-12-07 12:00') }), base).age_days_norm).toBe(0.5);
    expect(scoreTerms(task('a', { created_at: ist('2026-11-01 12:00') }), base).age_days_norm).toBe(1);
    expect(scoreTerms(task('a', { created_at: ist('2026-12-15 12:00') }), base).age_days_norm).toBe(0);
  });
  it('blocked', () => {
    expect(scoreTerms(task('a', { blocked: true }), base).blocked).toBe(1);
  });
  it('weights: max 10, min −2', () => {
    expect(
      scoreFromTerms({
        deadline_urgency: 1,
        goal_weight: 1,
        fits_free_time: 1,
        age_days_norm: 1,
        blocked: 0,
      }),
    ).toBe(10);
    expect(
      scoreFromTerms({
        deadline_urgency: 0,
        goal_weight: 0,
        fits_free_time: 0,
        age_days_norm: 0,
        blocked: 1,
      }),
    ).toBe(-2);
  });
  it('scoreTask exposes terms', () => {
    const s = scoreTask(
      task('a', { due_at: ist('2026-12-14 11:00'), created_at: ist('2026-12-14 12:00') }),
      base,
    );
    expect(s.score).toBe(4 + 2 * 0.5);
  });
});

describe('rankTasks', () => {
  it('ranks by score; filters done/dropped/inbox/deleted', () => {
    const tasks = [
      task('done', { status: 'done', due_at: ist('2026-12-14 11:00') }),
      task('dropped', { status: 'dropped' }),
      task('inbox', { status: 'inbox', due_at: ist('2026-12-14 11:00') }),
      task('deleted', { deleted_at: 'x' }),
      task('urgent', { due_at: ist('2026-12-14 18:00') }),
      task('goal', { goal_id: 'g' }),
      task('blocked', { blocked: true, due_at: ist('2026-12-14 18:00') }),
    ];
    const r = rankTasks(tasks, { ...base, goals: [goal('g')] });
    expect(r.map((x) => x.task_id)).toEqual(['urgent', 'goal', 'blocked']);
    expect(rankTasks(tasks, { ...base, includeInbox: true }).map((x) => x.task_id)[0]).toBe('inbox');
  });
  it('ties break by priority, due, created, id', () => {
    const t = { created_at: ist('2026-12-14 12:00') };
    const r = rankTasks(
      [
        task('b', { ...t, priority: 2 }),
        task('a', { ...t, priority: 2 }),
        task('c', { ...t, priority: 1 }),
        task('d', t),
      ],
      base,
    );
    expect(r.map((x) => x.task_id)).toEqual(['c', 'a', 'b', 'd']);
  });
  it('empty → [] / null', () => {
    expect(rankTasks([], base)).toEqual([]);
    expect(suggestNextAction([], base)).toBeNull();
  });
});
