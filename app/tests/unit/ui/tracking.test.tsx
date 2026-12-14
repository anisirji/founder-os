import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CheckinForm, type CheckinView } from '@ui/mini/QuickCheckin/CheckinForm';
import { parseSuggestion, reasonFromTerms } from '@ui/pages/Today/sections/next';

const checkin: CheckinView = {
  id: 'C1',
  dueAt: '2026-12-14T05:30:00.000Z',
  periodStart: '2026-12-14T04:30:00.000Z',
  periodEnd: '2026-12-14T05:30:00.000Z',
  status: 'pending',
  catchUp: false,
  needsInterpretation: false,
  planned: {
    id: 'B1',
    title: 'Interview prep',
    projectId: 'P1',
    taskId: 'T1',
    kind: 'flexible',
    minutes: 60,
  },
  plannedBlocks: [],
  periodMin: 60,
  timerMin: 35,
  confirmedMin: 0,
  recordedMin: 35,
  untrackedMin: 25,
};

function mockAni(handler: (name: string, input: unknown) => unknown) {
  const calls: { name: string; input: unknown }[] = [];
  window.ani = {
    run: vi.fn(async (name: string, input?: unknown) => {
      calls.push({ name, input });
      const out = handler(name, input);
      return out === undefined
        ? { ok: false, error: { code: 'unknown_command', message: `Unknown command: ${name}` } }
        : { ok: true, data: out, changes: [] };
    }),
    on: () => () => {},
  } as unknown as typeof window.ani;
  return calls;
}

const wrap = (ui: ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

const answered = {
  checkinId: 'C1',
  status: 'answered',
  responseKind: 'on_plan',
  intervalIds: [],
  trimmed: 0,
  needsInterpretation: false,
};

describe('CheckinForm', () => {
  it('shows the pre-fill with data-values and answers "On plan" with the extra fields', async () => {
    const calls = mockAni((name) =>
      name === 'list_projects'
        ? []
        : name === 'get_preferences'
          ? {}
          : name === 'record_checkin'
            ? answered
            : undefined,
    );
    wrap(<CheckinForm checkin={checkin} />);
    expect(screen.getByTestId('checkin-recorded-min')).toHaveAttribute('data-value', '35');
    expect(screen.getByTestId('checkin-untracked-min')).toHaveAttribute('data-value', '25');
    expect(screen.getByTestId('checkin-planned')).toHaveAttribute('data-value', 'Interview prep');
    await userEvent.type(screen.getByTestId('checkin-doing-text'), 'mock answers');
    await userEvent.type(screen.getByTestId('checkin-next-intent'), 'follow-ups');
    await userEvent.click(screen.getByTestId('checkin-confirm'));
    await waitFor(() => expect(calls.some((c) => c.name === 'record_checkin')).toBe(true));
    expect(calls.find((c) => c.name === 'record_checkin')?.input).toEqual({
      checkinId: 'C1',
      kind: 'on_plan',
      doingText: 'mock answers',
      nextIntent: 'follow-ups',
    });
  });

  it('Correct sends the text; free text falls back to a raw answer when interpret_checkin is missing', async () => {
    const calls = mockAni((name) =>
      name === 'list_projects'
        ? []
        : name === 'get_preferences'
          ? {}
          : name === 'record_checkin'
            ? answered
            : undefined,
    );
    wrap(<CheckinForm checkin={checkin} compact />);
    await userEvent.click(screen.getByTestId('checkin-correct'));
    await userEvent.type(screen.getByTestId('checkin-correct-text'), '11:45–12:15 Learning hotfix');
    await userEvent.click(screen.getByTestId('checkin-correct-submit'));
    await waitFor(() =>
      expect(calls.find((c) => c.name === 'record_checkin')?.input).toEqual({
        checkinId: 'C1',
        kind: 'correct',
        rawText: '11:45–12:15 Learning hotfix',
      }),
    );
  });

  it('Something else with only words goes through interpret_checkin first', async () => {
    const calls = mockAni((name) =>
      name === 'list_projects'
        ? []
        : name === 'get_preferences'
          ? {}
          : name === 'record_checkin'
            ? answered
            : undefined,
    );
    wrap(<CheckinForm checkin={checkin} />);
    await userEvent.click(screen.getByTestId('checkin-other'));
    await userEvent.type(screen.getByTestId('checkin-other-text'), 'call with a parent');
    await userEvent.click(screen.getByTestId('checkin-other-submit'));
    await waitFor(() => expect(calls.some((c) => c.name === 'record_checkin')).toBe(true));
    const names = calls.map((c) => c.name).filter((n) => n === 'interpret_checkin' || n === 'record_checkin');
    expect(names).toEqual(['interpret_checkin', 'record_checkin']);
    expect(calls.find((c) => c.name === 'record_checkin')?.input).toMatchObject({
      kind: 'other',
      rawText: 'call with a parent',
    });
  });
});

describe('Today parsers for other domains’ outputs', () => {
  it('parseSuggestion accepts several shapes', () => {
    expect(
      parseSuggestion({ task: { id: 't', title: 'Fix login', projectId: 'p' }, reason: 'due today' }),
    ).toEqual({
      taskId: 't',
      title: 'Fix login',
      projectId: 'p',
      reason: 'due today',
    });
    expect(parseSuggestion({ suggestion: { id: 't', title: 'X', project_id: null } })?.reason).toBeNull();
    expect(parseSuggestion(null)).toBeNull();
    // A1's get_next_action shape: { suggestion: { taskId, title, projectId, terms }, ranked, reason: null }
    const a1 = parseSuggestion({
      suggestion: {
        taskId: 't2',
        title: 'Apply to 5 jobs',
        projectId: 'career',
        dueAt: null,
        terms: { deadlineUrgency: 0, goalWeight: 0.75, fitsFreeTime: 1, ageDaysNorm: 0.1, blocked: 0 },
      },
      ranked: [],
      reason: null,
    });
    expect(a1).toEqual({
      taskId: 't2',
      title: 'Apply to 5 jobs',
      projectId: 'career',
      reason: 'Moves an active goal and fits the free time you have',
    });
    expect(reasonFromTerms({ deadlineUrgency: 1 }, '2026-12-14T00:00:00Z')).toBe('Overdue');
    expect(reasonFromTerms(null)).toBeNull();
    expect(parseSuggestion({ nothing: true })).toBeNull();
  });
});
