import { describe, expect, it } from 'vitest';
import { cardsForResult, entityOf, planCard, reportCard } from '@core/chat/cards';

const ctx = { tz: 'Asia/Kolkata', projectNames: { p1: 'Learning' }, newId: () => 'id' };
const task = {
  id: 't1',
  title: 'Fix login',
  nextAction: null,
  doneWhen: null,
  projectId: 'p1',
  goalId: 'g1',
  estimateMin: 90,
  priority: 2,
  dueAt: null,
  status: 'todo',
};

describe('chat card mapping', () => {
  it('detects entities by shape', () => {
    expect(entityOf(task)).toBe('task');
    expect(entityOf({ id: 'g', title: 'x', targetValue: 3, outcomeDefinition: null })).toBe('goal');
    expect(entityOf({ id: 'b', title: 'x', startAt: 'a', endAt: 'b', kind: 'flexible' })).toBe('block');
    expect(entityOf({ id: 'j', company: 'Stripe', role: 'PM' })).toBe('job');
    expect(entityOf({ id: 'l', name: 'IIT', workshopInterest: true })).toBe('lead');
    expect(entityOf({ id: 'i', startAt: 'a', endAt: 'b', source: 'timer', isWork: true })).toBe('interval');
    expect(entityOf({ nope: 1 })).toBeNull();
  });

  it('create_task → one clickable task row with project, estimate and goal link', () => {
    const [c] = cardsForResult('create_task', {}, task, ctx, { mutates: true });
    expect(c).toMatchObject({
      kind: 'rows',
      entity: 'task',
      title: 'Added task',
      rows: [
        {
          id: 't1',
          title: 'Fix login',
          subtitle: 'Learning · 1h 30m',
          href: '/goals?goal=g1',
          status: 'todo',
        },
      ],
    });
  });

  it('lists cap rows and count the rest', () => {
    const list = Array.from({ length: 9 }, (_, i) => ({ ...task, id: `t${i}` }));
    const [c] = cardsForResult('list_tasks', {}, list, ctx, { mutates: false });
    expect(c).toMatchObject({ kind: 'rows', more: 3 });
    expect(c!.kind === 'rows' && c.rows).toHaveLength(6);
  });

  it('context lookups produce no card; unknown mutations a done chip', () => {
    expect(
      cardsForResult('list_projects', {}, [{ id: 'p', name: 'x', area: 'career' }], ctx, { mutates: false }),
    ).toEqual([]);
    expect(cardsForResult('get_preferences', {}, {}, ctx, { mutates: false })).toEqual([]);
    expect(cardsForResult('set_preference', {}, { key: 'x' }, ctx, { mutates: true })).toEqual([
      { kind: 'done', id: 'id', label: 'Set preference', detail: null },
    ]);
  });

  it('propose_schedule → plan card with diff rows, warnings and the apply input', () => {
    const proposal = {
      summary: '1 new block',
      created: [
        {
          ref: 'n1',
          title: 'Learning login',
          projectId: 'p1',
          startAt: '2026-12-14T09:30:00.000Z',
          endAt: '2026-12-14T11:00:00.000Z',
          kind: 'flexible',
          protected: false,
          localDate: '2026-12-14',
        },
      ],
      moved: [],
      deleted: [],
      errors: [{ message: 'Overlaps Lunch' }],
      careerShare: { warning: 'Career share 40% is below the 60% target' },
      apply: { upserts: [{ title: 'Learning login' }], deletes: [] },
    };
    const [c] = cardsForResult('propose_schedule', {}, proposal, ctx, { mutates: false });
    expect(c).toMatchObject({
      kind: 'plan',
      date: '2026-12-14',
      status: 'pending',
      confirmationId: null,
      apply: proposal.apply,
      warnings: ['Overlaps Lunch', 'Career share 40% is below the 60% target'],
      changes: [{ op: 'add', title: 'Learning login', after: '15:00–16:30', locked: false }],
    });
    expect(planCard({ created: [], moved: [], deleted: [] }, ctx, { confirmationId: 'c1' })).toMatchObject({
      confirmationId: 'c1',
      changes: [],
    });
  });

  it('get_time_report → report card incl. §25 breaks', () => {
    const c = reportCard(
      {
        period: 'day',
        start: '2026-12-14',
        end: '2026-12-14',
        metrics: {
          planned_work_min: 480,
          recorded_in_plan_min: 400,
          untracked_min: 35,
          unplanned_work_min: 20,
          recorded_work_min: 420,
          breaks_in_plan_min: 45,
          break_ran_over_min: 15,
          plan_match: { pct: 83.4 },
          tracking_coverage: { pct: 75 },
          career_share: { pct: 62 },
          career_target: 0.6,
        },
        planned_by_project: { p1: 120 },
        recorded_by_project: { p1: 90, p2: 30 },
      },
      ctx,
    );
    expect(c).toMatchObject({
      kind: 'report',
      href: '/timeline/review?period=day&start=2026-12-14',
      metrics: { breaksInPlanMin: 45, breakRanOverMin: 15, planMatchPct: 83, careerTargetPct: 60 },
      projects: [
        { projectId: 'p1', plannedMin: 120, recordedMin: 90 },
        { projectId: 'p2', plannedMin: 0, recordedMin: 30 },
      ],
    });
  });

  it('check-in, navigate, capture and timer results', () => {
    expect(
      cardsForResult('get_pending_checkin', {}, { checkin: { id: 'c1' } }, ctx, { mutates: false })[0],
    ).toMatchObject({
      kind: 'checkin',
      checkinId: 'c1',
    });
    expect(
      cardsForResult('navigate', {}, { path: '/goals?goal=g', label: 'Open goal' }, ctx, {
        mutates: false,
      })[0],
    ).toMatchObject({
      kind: 'navigate',
      path: '/goals?goal=g',
    });
    expect(
      cardsForResult('capture_text', { text: 'hi' }, { id: 'i1' }, ctx, { mutates: true })[0],
    ).toMatchObject({
      kind: 'inbox',
      inboxItemId: 'i1',
    });
    expect(
      cardsForResult('start_session', {}, { session: { label: 'Prep' } }, ctx, { mutates: true })[0],
    ).toMatchObject({
      kind: 'done',
      label: 'Timer started',
      detail: 'Prep',
    });
  });
});
