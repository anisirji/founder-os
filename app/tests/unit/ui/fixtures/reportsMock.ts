import type {
  DayCoverage,
  DayPlanVsRecorded,
  DeviationEvent,
  GoalEffortResult,
  GoalEffortWeek,
  HeadlineStats,
  ProjectDayTotals,
  ProjectMeta,
  ReviewSummary,
  SuggestedChange,
  WeekAllocation,
} from '@ui/components/reports';

export const PROJECTS: ProjectMeta[] = [
  { id: 'p_career', name: 'Career', area: 'career', color: 'var(--project-career)' },
  { id: 'p_side', name: 'Side project', area: 'business', color: 'var(--project-side)' },
  { id: 'p_client', name: 'Client work', area: 'business', color: 'var(--project-client)' },
  { id: 'p_learning', name: 'Learning', area: 'business', color: 'var(--project-learning)' },
  { id: 'p_personal', name: 'Personal', area: 'business', color: 'var(--project-personal)' },
];

type ByProject = Record<string, number>;
const sum = (o: ByProject) => Object.values(o).reduce((a, b) => a + b, 0);

function day(
  date: string,
  planned: ByProject,
  recorded: ByProject,
  insidePlan: number,
  matching: number,
): {
  pvr: DayPlanVsRecorded;
  cov: DayCoverage;
} {
  const planned_minutes = sum(planned);
  const recorded_minutes = sum(recorded);
  return {
    pvr: {
      date,
      planned_by_project: planned,
      recorded_by_project: recorded,
      planned_minutes,
      recorded_minutes,
      untracked_minutes: Math.max(0, planned_minutes - recorded_minutes),
      evidence: { interval_ids: [`iv_${date}_1`, `iv_${date}_2`], block_ids: [`bl_${date}_1`] },
    },
    cov: {
      date,
      planned_minutes,
      coverage: planned_minutes ? insidePlan / planned_minutes : null,
      plan_match: insidePlan ? matching / insidePlan : null,
    },
  };
}

const DAYS = [
  day(
    '2026-12-07',
    { p_career: 240, p_client: 120, p_side: 60 },
    { p_career: 210, p_client: 135, p_side: 30 },
    360,
    315,
  ),
  day(
    '2026-12-08',
    { p_career: 180, p_learning: 150, p_personal: 90 },
    { p_career: 190, p_learning: 95, p_personal: 60 },
    330,
    270,
  ),
  day(
    '2026-12-09',
    { p_career: 240, p_client: 90, p_side: 90 },
    { p_career: 150, p_client: 140, p_side: 45 },
    300,
    210,
  ),
  day(
    '2026-12-10',
    { p_career: 210, p_learning: 120, p_personal: 60 },
    { p_career: 225, p_learning: 120, p_personal: 45 },
    380,
    350,
  ),
  day('2026-12-11', { p_career: 240, p_client: 120, p_side: 60 }, { p_career: 170, p_client: 80 }, 240, 200),
  day(
    '2026-12-12',
    { p_career: 120, p_personal: 120 },
    { p_career: 90, p_personal: 100, p_client: 30 },
    190,
    160,
  ),
  day('2026-12-13', {}, {}, 0, 0),
];

export const PLANNED_VS_RECORDED: DayPlanVsRecorded[] = DAYS.map((d) => d.pvr);
export const COVERAGE: DayCoverage[] = DAYS.map((d) => d.cov);
export const COVERAGE_SUMMARY = { coverage: 1800 / 2550, plan_match: 1505 / 1800 };

export const ALLOCATION: WeekAllocation[] = [
  { week_start: '2026-11-16', career_minutes: 1020, business_minutes: 960, career_share: 1020 / 1980 },
  { week_start: '2026-11-23', career_minutes: 1140, business_minutes: 840, career_share: 1140 / 1980 },
  { week_start: '2026-11-30', career_minutes: 1320, business_minutes: 690, career_share: 1320 / 2010 },
  { week_start: '2026-12-07', career_minutes: 1035, business_minutes: 1015, career_share: 1035 / 2050 },
];

export const GOALS: GoalEffortResult[] = [
  {
    goal_id: 'g_job',
    title: 'Land a senior frontend role',
    project_id: 'p_career',
    status: 'active',
    effort_minutes: 1035,
    weekly_commit_minutes: 1200,
    result: {
      kind: 'binary',
      done: false,
      indicators: [
        { indicator_id: 'i_apps', name: 'Applications', count: 4, weekly_target: 5 },
        { indicator_id: 'i_mocks', name: 'Mock interviews', count: 2, weekly_target: 2 },
      ],
    },
  },
  {
    goal_id: 'g_side',
    title: 'Enrol 60 Side project students',
    project_id: 'p_side',
    status: 'active',
    effort_minutes: 75,
    weekly_commit_minutes: 240,
    result: { kind: 'numeric', current_value: 18, target_value: 60, unit: 'students' },
    deadline: '2027-03-31',
  },
  {
    goal_id: 'g_learning',
    title: 'Ship Learning driver app v1',
    project_id: 'p_learning',
    status: 'active',
    effort_minutes: 215,
    weekly_commit_minutes: 180,
    result: { kind: 'binary', done: true, indicators: [] },
  },
  {
    goal_id: 'g_client',
    title: 'Client work: 200 weekly active users',
    project_id: 'p_client',
    status: 'active',
    effort_minutes: 385,
    weekly_commit_minutes: null,
    result: { kind: 'numeric', current_value: 142, target_value: 200, unit: 'WAU' },
  },
];

export const GOAL_EFFORT_WEEKS: GoalEffortWeek[] = [
  { week_start: '2026-10-19', effort_minutes: 640 },
  { week_start: '2026-10-26', effort_minutes: 900 },
  { week_start: '2026-11-02', effort_minutes: 1260 },
  { week_start: '2026-11-09', effort_minutes: 1110 },
  { week_start: '2026-11-16', effort_minutes: 1020 },
  { week_start: '2026-11-23', effort_minutes: 1140 },
  { week_start: '2026-11-30', effort_minutes: 1320 },
  { week_start: '2026-12-07', effort_minutes: 1035 },
];

export const WEEK_STATS: HeadlineStats = {
  plan_match: COVERAGE_SUMMARY.plan_match,
  coverage: COVERAGE_SUMMARY.coverage,
  career_share: 1035 / 2050,
  untracked_minutes: PLANNED_VS_RECORDED.reduce((a, d) => a + d.untracked_minutes, 0),
};

export const TODAY_STATS: HeadlineStats = { plan_match: 0.83, coverage: 0.75, career_share: 0.62 };

export const WEEK_SUMMARY: ReviewSummary = {
  model: 'claude',
  claims: [
    {
      id: 'c1',
      text: 'Career share was 50% this week, 10 points under the 60% target, after 66% the week before.',
      evidence: [
        { type: 'review', id: 'rv_2026w49', label: 'Week 30 Nov' },
        { type: 'interval', id: 'iv_2026-12-09_1', label: 'Wed Client work 140m' },
      ],
    },
    {
      id: 'c2',
      text: 'Wednesday’s interview prep block lost 90 minutes to Client work bug fixing.',
      evidence: [
        { type: 'block', id: 'bl_2026-12-09_1', label: 'Wed 10:00 Interview prep' },
        { type: 'checkin', id: 'ck_2026-12-09_11', label: 'Wed 11:00' },
      ],
    },
    {
      id: 'c3',
      text: 'Friday had the most untracked time: 170 minutes planned with nothing recorded.',
      evidence: [{ type: 'checkin', id: 'ck_2026-12-11_15', label: 'Fri 15:00 missed' }],
    },
    {
      id: 'c4',
      text: 'Side project got 75 of its 240 committed minutes, and enrolments stayed at 18.',
      evidence: [
        { type: 'goal', id: 'g_side', label: 'Enrol 60 students' },
        { type: 'goal_progress', id: 'gp_8812', label: '+0 this week' },
      ],
    },
    {
      id: 'c5',
      text: 'Thursday matched the plan best at 92%.',
      evidence: [{ type: 'interval', id: 'iv_2026-12-10_1', label: 'Thu timeline' }],
    },
  ],
};

export const WEEK_SUGGESTION: SuggestedChange = {
  id: 's1',
  title: 'Protect 10:00–12:00 for interview prep on Mon, Wed and Fri',
  rationale:
    'Both weeks under the 60% target lost morning career blocks to Client work fixes. Marking them protected stops them being moved.',
  evidence: [
    { type: 'block', id: 'bl_2026-12-09_1', label: 'Wed 10:00 block' },
    { type: 'block', id: 'bl_2026-12-11_1', label: 'Fri 10:00 block' },
  ],
  apply_label: 'Apply to next week',
  command: { name: 'apply_schedule', input: { protect: ['mon', 'wed', 'fri'] } },
};

/* daily */

export const DAY_TOTALS: ProjectDayTotals[] = [
  { project_id: 'p_career', planned_minutes: 240, recorded_minutes: 150 },
  { project_id: 'p_client', planned_minutes: 90, recorded_minutes: 140 },
  { project_id: 'p_side', planned_minutes: 90, recorded_minutes: 45 },
];

export const DAY_STATS: HeadlineStats = { plan_match: 0.7, coverage: 300 / 420, career_share: 150 / 335 };

export const DEVIATIONS: DeviationEvent[] = [
  {
    id: 'dv1',
    start_at: '2026-12-09T05:00:00Z',
    end_at: '2026-12-09T06:30:00Z',
    minutes: 90,
    planned_project_id: 'p_career',
    planned_title: 'Interview prep',
    recorded_project_id: 'p_client',
    recorded_label: 'Client work login bug',
    reason: 'Prod login broke for 40 users, had to fix it first.',
    evidence: [
      { type: 'checkin', id: 'ck_2026-12-09_11', label: 'Wed 11:00' },
      { type: 'interval', id: 'iv_2026-12-09_2', label: 'Wed 10:30–12:00' },
    ],
  },
  {
    id: 'dv2',
    start_at: '2026-12-09T10:30:00Z',
    end_at: '2026-12-09T11:15:00Z',
    minutes: 45,
    planned_project_id: 'p_side',
    planned_title: 'Side project outreach',
    recorded_project_id: null,
    recorded_label: 'Untracked',
    reason: null,
    evidence: [{ type: 'checkin', id: 'ck_2026-12-09_17', label: 'Wed 17:00 missed' }],
  },
];

export const DAY_SUMMARY: ReviewSummary = {
  claims: [
    {
      id: 'd1',
      text: 'Interview prep got 150 of 240 planned minutes; 90 went to the Client work login bug.',
      evidence: [{ type: 'checkin', id: 'ck_2026-12-09_11', label: 'Wed 11:00' }],
    },
    {
      id: 'd2',
      text: 'The 16:00 Side project outreach block has no record.',
      evidence: [],
    },
  ],
};

export const DAY_SUGGESTION: SuggestedChange = {
  id: 'ds1',
  title: 'Move Side project outreach to tomorrow 14:00 (45 min)',
  rationale: 'Tomorrow afternoon has a free 60-minute gap and no fixed blocks.',
  evidence: [{ type: 'block', id: 'bl_2026-12-10_free', label: 'Thu 14:00 gap' }],
  apply_label: 'Move block',
};
