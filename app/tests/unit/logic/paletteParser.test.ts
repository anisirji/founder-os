import { describe, expect, it } from 'vitest';
import { isFallback, parsePalette, type PaletteContext } from '@core/logic/paletteParser';
import type { GoalIndicator } from '@core/logic/types';
import { LON, PROJECTS, goal, ist, lon, task } from './helpers';

const TASKS = [
  task('t_prep', { title: 'Interview preparation', project_id: 'p_career' }),
  task('t_login', { title: 'Fix Learning driver login', project_id: 'p_learning' }),
  task('t_logout', { title: 'Fix Learning logout', project_id: 'p_learning' }),
  task('t_done', { title: 'Old finished thing', status: 'done' }),
  task('t_review', { title: 'Code review', project_id: 'p_personal' }),
];
const GOALS = [
  goal('g_job', { title: 'Land a frontend job', project_id: 'p_career', kind: 'binary' }),
  goal('g_side', { title: 'Enrol 60 Side project students', project_id: 'p_side', unit: 'students' }),
  goal('g_paused', { title: 'Paused goal', status: 'paused' }),
];
const INDICATORS: GoalIndicator[] = [
  { id: 'ind_apps', goal_id: 'g_job', name: 'Applications', weekly_target: 10 },
  { id: 'ind_calls', goal_id: 'g_side', name: 'Demo calls', weekly_target: 5 },
];
const CTX: PaletteContext = {
  now: ist('2026-12-14 12:00'), // Monday
  timezone: 'Asia/Kolkata',
  projects: PROJECTS,
  tasks: TASKS,
  goals: GOALS,
  indicators: INDICATORS,
};
const p = (s: string, ctx: Partial<PaletteContext> = {}) => parsePalette(s, { ...CTX, ...ctx });

describe('add task', () => {
  it.each([
    ['add task fix login 90m Learning', { title: 'fix login', estimate_min: 90, project_id: 'p_learning' }],
    [
      'add task call recruiter tomorrow 5pm 30m career p1',
      {
        title: 'call recruiter',
        estimate_min: 30,
        priority: 1,
        project_id: 'p_career',
        due_at: ist('2026-12-15 17:00'),
      },
    ],
    ['Add Task Write blog post', { title: 'Write blog post' }],
    ['add task write docs 1h', { title: 'write docs', estimate_min: 60 }],
    ['add task write docs 1.5h', { title: 'write docs', estimate_min: 90 }],
    ['add task write docs 1h30m', { title: 'write docs', estimate_min: 90 }],
    ['add task write docs 1h30', { title: 'write docs', estimate_min: 90 }],
    ['add task write docs 45 min', { title: 'write docs', estimate_min: 45 }],
    ['add task write docs 2 hours', { title: 'write docs', estimate_min: 120 }],
    ['add task demo video personal', { title: 'demo video', project_id: 'p_personal' }],
    ['add task demo video #SideProject', { title: 'demo video #SideProject' }],
    ['add task demo video #Learning', { title: 'demo video', project_id: 'p_learning' }],
    ['add task ship release for Side project', { title: 'ship release', project_id: 'p_side' }],
    ['add task pay rent p2', { title: 'pay rent', priority: 2 }],
    ['add task pay rent P4', { title: 'pay rent', priority: 4 }],
    ['add task send invoice today', { title: 'send invoice', due_at: ist('2026-12-14 23:59') }],
    ['add task send invoice tonight', { title: 'send invoice', due_at: ist('2026-12-14 21:00') }],
    ['add task send invoice tmr', { title: 'send invoice', due_at: ist('2026-12-15 23:59') }],
    ['add task send invoice by friday', { title: 'send invoice', due_at: ist('2026-12-18 23:59') }],
    ['add task send invoice on fri', { title: 'send invoice', due_at: ist('2026-12-18 23:59') }],
    ['add task weekly sync monday 10am', { title: 'weekly sync', due_at: ist('2026-12-21 10:00') }],
    [
      'add task weekly sync next monday at 10:30am',
      { title: 'weekly sync', due_at: ist('2026-12-21 10:30') },
    ],
    ['add task file taxes 2026-12-31', { title: 'file taxes', due_at: ist('2026-12-31 23:59') }],
    ['add task file taxes dec 20', { title: 'file taxes', due_at: ist('2026-12-20 23:59') }],
    ['add task file taxes 20 dec', { title: 'file taxes', due_at: ist('2026-12-20 23:59') }],
    ['add task new year plan jan 2', { title: 'new year plan', due_at: ist('2027-01-02 23:59') }],
    ['add task standup at 5 pm', { title: 'standup', due_at: ist('2026-12-14 17:00') }],
    ['add task standup 17:30', { title: 'standup', due_at: ist('2026-12-14 17:30') }],
    ['add task standup 9am', { title: 'standup', due_at: ist('2026-12-15 09:00') }], // past today → tomorrow
    ['add task lunch noon tomorrow', { title: 'lunch', due_at: ist('2026-12-15 12:00') }],
    ['add task SAT exam prep', { title: 'SAT exam prep' }],
    ['add task read chapter 5', { title: 'read chapter 5' }],
    ['add task buy 2 mangoes', { title: 'buy 2 mangoes' }],
    ['new task call mom', { title: 'call mom' }],
    ['create a task call mom', { title: 'call mom' }],
    ['task: call mom 15m', { title: 'call mom', estimate_min: 15 }],
    ['todo: call mom', { title: 'call mom' }],
    ['add task   spaced    out   title  ', { title: 'spaced out title' }],
    ['add task Career fair prep', { title: 'fair prep', project_id: 'p_career' }],
  ])('%s', (text, input) => {
    expect(p(text)).toEqual({ command: 'create_task', input });
  });

  it('uses the context timezone for dates (London)', () => {
    expect(p('add task call bank tomorrow 5pm', { timezone: LON, now: lon('2026-03-28 12:00') })).toEqual({
      command: 'create_task',
      input: { title: 'call bank', due_at: lon('2026-03-29 17:00') },
    });
    expect(lon('2026-03-29 17:00')).toBe('2026-03-29T16:00:00.000Z');
  });

  it('configurable default due time', () => {
    expect(p('add task x tomorrow', { defaultDueTime: '18:00' })).toMatchObject({
      input: { due_at: ist('2026-12-15 18:00') },
    });
  });

  it.each([
    ['add task', 'incomplete'],
    ['add task 90m', 'incomplete'],
    ['add task p1 tomorrow', 'incomplete'],
    ['add task fix login Learning Side project', 'ambiguous'],
    ['add task fix login 30m 1h', 'ambiguous'],
    ['add task fix login p1 p2', 'ambiguous'],
    ['add task fix login today tomorrow', 'ambiguous'],
    ['add task review next week', 'unsupported_date'],
    ['add task review this weekend', 'unsupported_date'],
    ['add task review eod', 'unsupported_date'],
    ['add task review in 3 days', 'unsupported_date'],
    ['add task review tomorrow morning', 'unsupported_date'],
    ['add task review midnight', 'unsupported_date'],
    ['add task review 0m', 'unrecognized'],
    ['add task file taxes feb 30', 'unsupported_date'],
    ['add task file taxes 2026-02-30', 'unsupported_date'],
  ])('%s → AI (%s)', (text, reason) => {
    expect(p(text)).toMatchObject({ fallback: 'ai', reason });
  });

  it('ambiguous project returns candidates in mention order', () => {
    expect(p('add task fix login Learning Side project')).toMatchObject({
      candidates: ['p_learning', 'p_side'],
    });
  });

  it('connector before a mid-sentence time is dropped; project removed from the middle', () => {
    expect(p('add task call ravi at 5pm about Learning offer')).toEqual({
      command: 'create_task',
      input: { title: 'call ravi about offer', project_id: 'p_learning', due_at: ist('2026-12-14 17:00') },
    });
  });

  it('archived projects are not matched', () => {
    expect(
      p('add task demo Learning', {
        projects: PROJECTS.map((x) => (x.id === 'p_learning' ? { ...x, archived: true } : x)),
      }),
    ).toEqual({ command: 'create_task', input: { title: 'demo Learning' } });
  });
});

describe('start / pause / stop', () => {
  it.each([
    ['start interview prep', 't_prep', 'p_career'],
    ['start Interview Preparation', 't_prep', 'p_career'],
    ['start working on interview prep', 't_prep', 'p_career'],
    ['start driver login', 't_login', 'p_learning'],
    ['start fix learning driver', 't_login', 'p_learning'],
    ['start code review', 't_review', 'p_personal'],
  ])('%s', (text, task_id, project_id) => {
    expect(p(text)).toEqual({ command: 'start_session', input: { task_id, project_id } });
  });
  it('project name starts a project session', () => {
    expect(p('start Client work')).toEqual({
      command: 'start_session',
      input: { task_id: null, project_id: 'p_client' },
    });
  });
  it('ambiguous task → AI with candidates', () => {
    expect(p('start fix learning')).toEqual({
      fallback: 'ai',
      reason: 'ambiguous',
      text: 'start fix learning',
      candidates: ['t_login', 't_logout'],
    });
  });
  it('done tasks are not started; no match → AI', () => {
    expect(p('start old finished thing')).toMatchObject({ fallback: 'ai', reason: 'no_match' });
    expect(p('start something new', { tasks: [] })).toMatchObject({ fallback: 'ai', reason: 'no_match' });
  });
  it('bare start → AI', () => {
    expect(p('start')).toMatchObject({ fallback: 'ai', reason: 'incomplete' });
  });
  it.each(['pause', 'Pause', 'pause timer', 'pause the session', 'pause.'])('%s', (t) => {
    expect(p(t)).toEqual({ command: 'pause_session', input: {} });
  });
  it.each(['stop', 'STOP', 'stop timer', 'stop the timer'])('%s', (t) => {
    expect(p(t)).toEqual({ command: 'stop_session', input: {} });
  });
  it('pause with extra words is not guessed', () => {
    expect(p('pause for 10 minutes')).toMatchObject({ fallback: 'ai' });
  });
});

describe('plan', () => {
  it.each([
    ['plan tomorrow', '2026-12-15'],
    ['Plan Tomorrow', '2026-12-15'],
    ['plan today', '2026-12-14'],
    ['plan my day', '2026-12-14'],
    ['plan', '2026-12-14'],
    ['plan friday', '2026-12-18'],
    ['plan sat', '2026-12-19'],
    ['plan for tomorrow', '2026-12-15'],
    ['plan 2026-12-22', '2026-12-22'],
    ['plan dec 24', '2026-12-24'],
  ])('%s → %s', (text, date) => {
    expect(p(text)).toEqual({ command: 'propose_schedule', input: { date } });
  });
  it('plan date uses the local date (late night IST is already the next day)', () => {
    expect(p('plan today', { now: '2026-12-14T19:00:00.000Z' })).toEqual({
      command: 'propose_schedule',
      input: { date: '2026-12-15' },
    });
  });
  it.each(['plan feb 30', 'plan my week', 'plan tomorrow with 2h for Client work', 'plan next week'])(
    '%s → AI',
    (t) => {
      expect(p(t)).toMatchObject({ fallback: 'ai' });
    },
  );
});

describe('log goal progress', () => {
  it.each([
    [
      'log 3 applications to frontend job',
      { goal_id: 'g_job', value_delta: 3, note: 'applications', indicator_id: 'ind_apps' },
    ],
    [
      'log 3 applications to Land a frontend job',
      { goal_id: 'g_job', value_delta: 3, note: 'applications', indicator_id: 'ind_apps' },
    ],
    [
      'log 1 application for frontend job',
      { goal_id: 'g_job', value_delta: 1, note: 'application', indicator_id: 'ind_apps' },
    ],
    [
      'log 3 applications',
      { goal_id: 'g_job', value_delta: 3, note: 'applications', indicator_id: 'ind_apps' },
    ],
    [
      'log 2 demo calls',
      { goal_id: 'g_side', value_delta: 2, note: 'demo calls', indicator_id: 'ind_calls' },
    ],
    [
      'log 5 students to side students',
      { goal_id: 'g_side', value_delta: 5, note: 'students', indicator_id: null },
    ],
    [
      'log 5 students to Side project',
      { goal_id: 'g_side', value_delta: 5, note: 'students', indicator_id: null },
    ],
    ['log 4 to enrol 60', { goal_id: 'g_side', value_delta: 4, note: null, indicator_id: null }],
    [
      'log 2.5 students to enrol',
      { goal_id: 'g_side', value_delta: 2.5, note: 'students', indicator_id: null },
    ],
  ])('%s', (text, input) => {
    expect(p(text)).toEqual({ command: 'log_goal_progress', input });
  });
  it.each([
    ['log 3 applications to nonexistent goal', 'no_match'],
    ['log 3 widgets', 'no_match'],
    ['log 3', 'incomplete'],
    ['log 2h on Client work', 'unrecognized'],
    ['log 90 min interview prep', 'unrecognized'],
    ['log some stuff', 'unrecognized'],
    ['log 0 applications', 'unrecognized'],
    ['log 1 to paused goal', 'no_match'],
  ])('%s → AI (%s)', (text, reason) => {
    expect(p(text)).toMatchObject({ fallback: 'ai', reason });
  });
  it('ambiguous goal → AI with candidates', () => {
    const goals = [...GOALS, goal('g_job2', { title: 'Land a backend job' })];
    expect(p('log 1 to land a', { goals })).toMatchObject({
      fallback: 'ai',
      reason: 'ambiguous',
      candidates: ['g_job', 'g_job2'],
    });
  });
});

describe('capture', () => {
  it.each([
    ['capture idea: voice notes for Learning', 'idea: voice notes for Learning'],
    ['Capture   remember to call Ravi', 'remember to call Ravi'],
    ['capture: buy milk', 'buy milk'],
  ])('%s', (text, body) => {
    expect(p(text)).toEqual({ command: 'capture_text', input: { text: body } });
  });
  it('keeps internal newlines', () => {
    expect(p('capture line one\nline two')).toEqual({
      command: 'capture_text',
      input: { text: 'line one\nline two' },
    });
  });
  it('bare capture → AI', () => {
    expect(p('capture')).toMatchObject({ fallback: 'ai', reason: 'incomplete' });
  });
});

describe('fallbacks', () => {
  it.each([
    '',
    '   ',
    'what should I do next?',
    'move Client work after my interview',
    'resume',
    'add fix login',
    'starting tomorrow',
  ])('%j → AI', (t) => {
    expect(isFallback(p(t))).toBe(true);
  });
  it('fallback carries the original text', () => {
    expect(p('what now?')).toEqual({ fallback: 'ai', reason: 'unrecognized', text: 'what now?' });
  });
  it('works with an empty context', () => {
    expect(
      parsePalette('start interview prep', { now: CTX.now, timezone: CTX.timezone, projects: [] }),
    ).toMatchObject({ fallback: 'ai' });
    expect(parsePalette('add task x', { now: CTX.now, timezone: CTX.timezone, projects: [] })).toEqual({
      command: 'create_task',
      input: { title: 'x' },
    });
  });
});
