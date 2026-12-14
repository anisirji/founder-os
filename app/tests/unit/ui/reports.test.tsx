import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  AiSummary,
  Allocation6040,
  GoalEffortVsResult,
  PlannedVsRecorded,
  SuggestionCard,
  TodayStatLine,
  WeeklyReview,
  fmtMinutes,
  fmtPct,
  type ReviewSummary,
} from '@ui/components/reports';
import * as M from './fixtures/reportsMock';

describe('format', () => {
  it('formats minutes and ratios', () => {
    expect(fmtMinutes(190)).toBe('3h 10m');
    expect(fmtMinutes(45)).toBe('45m');
    expect(fmtMinutes(120)).toBe('2h');
    expect(fmtPct(0.834)).toBe('83%');
    expect(fmtPct(null)).toBe('—');
  });
});

describe('TodayStatLine', () => {
  it('renders the exact Today line and never says "productive"', () => {
    render(<TodayStatLine stats={{ plan_match: 0.83, coverage: 0.75, career_share: 0.62 }} />);
    const line = screen.getByTestId('today-stat-line');
    expect(line.textContent?.replace(/\s+/g, ' ').replace(' , ', ' ')).toContain('Today: plan match 83%');
    expect(line).toHaveTextContent(/coverage 75%/);
    expect(line).toHaveTextContent(/career 62%/);
    expect(line.textContent?.toLowerCase()).not.toContain('productive');
  });

  it('shows a dash when a ratio has no denominator', () => {
    render(<TodayStatLine stats={{ plan_match: null, coverage: null, career_share: null }} />);
    expect(screen.getByTestId('today-stat-line')).toHaveTextContent(/plan match —/);
  });
});

describe('AiSummary', () => {
  it('caps the summary at 5 claims and fires onEvidenceClick with the ref', async () => {
    const onEvidenceClick = vi.fn();
    const six: ReviewSummary = {
      claims: [...M.WEEK_SUMMARY.claims, { id: 'c6', text: 'A sixth claim.', evidence: [] }],
    };
    render(<AiSummary summary={six} onEvidenceClick={onEvidenceClick} />);
    const list = screen.getByRole('list', { name: 'Review claims' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
    expect(screen.queryByText('A sixth claim.')).toBeNull();

    await userEvent.click(
      screen.getByRole('button', { name: /Evidence: Plan block, Wed 10:00 Interview prep/ }),
    );
    expect(onEvidenceClick).toHaveBeenCalledWith({
      type: 'block',
      id: 'bl_2026-12-09_1',
      label: 'Wed 10:00 Interview prep',
    });
  });

  it('renders claim text as text, not HTML', () => {
    render(
      <AiSummary
        summary={{ claims: [{ id: 'x', text: '<b>bold</b> claim', evidence: [] }] }}
        onEvidenceClick={() => {}}
      />,
    );
    expect(screen.getByText('<b>bold</b> claim')).toBeInTheDocument();
    expect(screen.getByText('(no linked records)')).toBeInTheDocument();
  });
});

describe('SuggestionCard', () => {
  it('applies the one suggestion', async () => {
    const onApply = vi.fn();
    render(<SuggestionCard suggestion={M.WEEK_SUGGESTION} onApply={onApply} onEvidenceClick={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: 'Apply to next week' }));
    expect(onApply).toHaveBeenCalledWith(M.WEEK_SUGGESTION);
  });

  it('shows applying and applied states', () => {
    const { rerender } = render(
      <SuggestionCard
        suggestion={M.WEEK_SUGGESTION}
        applyState="applying"
        onApply={() => {}}
        onEvidenceClick={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: 'Applying…' })).toBeDisabled();
    rerender(
      <SuggestionCard
        suggestion={M.WEEK_SUGGESTION}
        applyState="applied"
        onApply={() => {}}
        onEvidenceClick={() => {}}
      />,
    );
    expect(screen.getByText('Applied')).toBeInTheDocument();
  });
});

describe('charts', () => {
  it('PlannedVsRecorded table view lists untracked minutes for every day', async () => {
    render(<PlannedVsRecorded days={M.PLANNED_VS_RECORDED} projects={M.PROJECTS} />);
    expect(screen.getByText('Untracked')).toBeInTheDocument(); // legend
    await userEvent.click(screen.getByRole('button', { name: 'table' }));
    const table = screen.getByRole('table');
    const fri = within(table).getByRole('row', { name: /Fri 11 Dec/ });
    expect(fri).toHaveTextContent('2h 50m'); // 420 planned − 250 recorded
  });

  it('PlannedVsRecorded table day buttons call onDayClick', async () => {
    const onDayClick = vi.fn();
    render(<PlannedVsRecorded days={M.PLANNED_VS_RECORDED} projects={M.PROJECTS} onDayClick={onDayClick} />);
    await userEvent.click(screen.getByRole('button', { name: 'table' }));
    await userEvent.click(screen.getByRole('button', { name: 'Wed 9 Dec' }));
    expect(onDayClick).toHaveBeenCalledWith('2026-12-09');
  });

  it('Allocation6040 headline states share vs the 60% target', () => {
    render(<Allocation6040 weeks={M.ALLOCATION} />);
    expect(screen.getByText(/This week: career/)).toHaveTextContent(
      'career 50% · business 50% (target 60/40, 10 pts below)',
    );
  });

  it('GoalEffortVsResult exposes meters with readable values', () => {
    render(<GoalEffortVsResult goals={M.GOALS} projects={M.PROJECTS} />);
    const effort = screen.getByRole('meter', { name: 'Enrol 60 Side project students: effort this week' });
    expect(effort).toHaveAttribute('aria-valuetext', '1h 15m of 4h');
    expect(screen.getByRole('meter', { name: 'Enrol 60 Side project students: result' })).toHaveAttribute(
      'aria-valuetext',
      '18 / 60 students',
    );
    expect(screen.getByText('Done')).toBeInTheDocument();
  });
});

describe('WeeklyReview', () => {
  it('renders four charts, the summary and exactly one Apply button', () => {
    render(
      <WeeklyReview
        week_start="2026-12-07"
        stats={M.WEEK_STATS}
        projects={M.PROJECTS}
        planned_vs_recorded={M.PLANNED_VS_RECORDED}
        allocation={M.ALLOCATION}
        goals={M.GOALS}
        coverage={M.COVERAGE}
        summary={M.WEEK_SUMMARY}
        suggestion={M.WEEK_SUGGESTION}
        onEvidenceClick={() => {}}
        onApplySuggestion={() => {}}
      />,
    );
    expect(screen.getAllByRole('figure')).toHaveLength(4);
    expect(screen.getAllByRole('button', { name: /Apply/ })).toHaveLength(1);
    expect(document.body.textContent?.toLowerCase()).not.toContain('productive');
  });
});
