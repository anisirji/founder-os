import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { splitInterval, validateIntervals } from '@ui/components/checkin/correction';
import { CorrectForm } from '@ui/components/checkin/CorrectForm';
import { QuickCheckIn } from '@ui/components/checkin/QuickCheckIn';
import { DEFAULT_PROJECTS as projects } from '@ui/lib/projects';
import { checkIn, tasks } from './fixtures/mock';
import type { CorrectionInterval } from '@ui/types';

const S = '2026-12-14T04:30:00.000Z';
const E = '2026-12-14T05:30:00.000Z';
const iv = (
  key: string,
  start: string,
  end: string,
  extra: Partial<CorrectionInterval> = {},
): CorrectionInterval => ({
  key,
  start,
  end,
  projectId: 'career',
  taskId: null,
  label: '',
  isWork: true,
  ...extra,
});

describe('correction helpers', () => {
  it('splits an interval at a 5-minute-snapped midpoint', () => {
    const out = splitInterval([iv('a', S, E)], 'a', () => 'b');
    expect(out).toHaveLength(2);
    expect(out[0]!.end).toBe('2026-12-14T05:00:00.000Z');
    expect(out[1]).toMatchObject({ key: 'b', start: '2026-12-14T05:00:00.000Z', end: E });
  });
  it('flags overlaps, missing projects and reports unassigned minutes', () => {
    const r = validateIntervals(S, E, [
      iv('a', S, '2026-12-14T05:00:00.000Z'),
      iv('b', '2026-12-14T04:50:00.000Z', '2026-12-14T05:10:00.000Z', { projectId: null }),
    ]);
    expect(r.issues.map((i) => i.message)).toEqual(
      expect.arrayContaining(['Overlaps the interval before it.', 'Pick a project.']),
    );
    expect(r.unassignedMin).toBe(20);
  });
});

describe('CorrectForm', () => {
  it('splits the period and submits sorted intervals', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <CorrectForm
        periodStart={S}
        periodEnd={E}
        projects={projects}
        tasks={tasks}
        initialIntervals={[iv('a', S, E)]}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('button', { name: /split interval 1/i }));
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    // second half has no project yet → still valid because project is inherited
    await user.click(screen.getByRole('button', { name: /save correction/i }));
    expect(onSubmit).toHaveBeenCalledOnce();
    const out = onSubmit.mock.calls[0]![0] as CorrectionInterval[];
    expect(out.map((x) => x.start)).toEqual([S, '2026-12-14T05:00:00.000Z']);
  });
  it('disables save while an interval has no project', () => {
    render(
      <CorrectForm
        periodStart={S}
        periodEnd={E}
        projects={projects}
        tasks={tasks}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: /save correction/i })).toBeDisabled();
    expect(screen.getByText('Pick a project.')).toBeInTheDocument();
  });
});

describe('QuickCheckIn', () => {
  it('fits the 360×220 mini window and sends a typed reply', async () => {
    const onReplyText = vi.fn();
    render(
      <QuickCheckIn
        checkIn={checkIn}
        projects={projects}
        onConfirm={vi.fn()}
        onCorrect={vi.fn()}
        onBreak={vi.fn()}
        onVoice={vi.fn()}
        onReplyText={onReplyText}
        onSkip={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog.className).toContain('h-[220px]');
    expect(dialog.className).toContain('w-[360px]');
    await userEvent.type(screen.getByLabelText('Reply in your own words'), 'recruiter call{Enter}');
    expect(onReplyText).toHaveBeenCalledWith('recruiter call');
  });
});
