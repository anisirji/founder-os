import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { NowCard } from '@ui/components/today/NowCard';
import { CheckInCard } from '@ui/components/today/CheckInCard';
import { OutcomesCard } from '@ui/components/today/OutcomesCard';
import { TodayStats } from '@ui/components/today/TodayStats';
import { TooltipProvider } from '@ui/components/ui/tooltip';
import { DEFAULT_PROJECTS as projects } from '@ui/lib/projects';
import { checkIn, nowTask, outcomes } from './fixtures/mock';

describe('NowCard', () => {
  it('shows elapsed / estimate, done-when and project · goal', () => {
    render(
      <NowCard
        task={nowTask}
        projects={projects}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onComplete={vi.fn()}
        onSwitchTask={vi.fn()}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Interview preparation' })).toBeInTheDocument();
    expect(screen.getByText('00:35')).toBeInTheDocument();
    expect(screen.getByText('/ 1h')).toBeInTheDocument();
    expect(screen.getByText('2 mock answers recorded')).toBeInTheDocument();
    expect(screen.getByText('Career')).toBeInTheDocument();
    expect(screen.getByText(/Job goal/)).toBeInTheDocument();
  });

  it('calls Pause / Complete / Switch task, and shows Resume when paused', async () => {
    const user = userEvent.setup();
    const onPause = vi.fn();
    const onComplete = vi.fn();
    const onSwitchTask = vi.fn();
    const onResume = vi.fn();
    const { rerender } = render(
      <NowCard
        task={nowTask}
        projects={projects}
        onPause={onPause}
        onResume={onResume}
        onComplete={onComplete}
        onSwitchTask={onSwitchTask}
      />,
    );
    await user.click(screen.getByRole('button', { name: /pause/i }));
    await user.click(screen.getByRole('button', { name: /complete/i }));
    await user.click(screen.getByRole('button', { name: /switch task/i }));
    expect(onPause).toHaveBeenCalledOnce();
    expect(onComplete).toHaveBeenCalledOnce();
    expect(onSwitchTask).toHaveBeenCalledOnce();
    rerender(
      <NowCard
        task={{ ...nowTask, state: 'paused' }}
        projects={projects}
        onPause={onPause}
        onResume={onResume}
        onComplete={onComplete}
        onSwitchTask={onSwitchTask}
      />,
    );
    await user.click(screen.getByRole('button', { name: /resume/i }));
    expect(onResume).toHaveBeenCalledOnce();
  });

  it('renders a one-sentence, one-button empty state', async () => {
    const onStartNext = vi.fn();
    render(
      <NowCard
        task={null}
        projects={projects}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onComplete={vi.fn()}
        onSwitchTask={vi.fn()}
        onStartNext={onStartNext}
      />,
    );
    expect(screen.getAllByRole('button')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Start next task' }));
    expect(onStartNext).toHaveBeenCalled();
  });
});

describe('CheckInCard', () => {
  it('shows planned, recorded and untracked and wires the four actions', async () => {
    const user = userEvent.setup();
    const h = { onConfirm: vi.fn(), onCorrect: vi.fn(), onBreak: vi.fn(), onVoice: vi.fn() };
    render(<CheckInCard checkIn={checkIn} projects={projects} {...h} />);
    expect(screen.getByText('Interview prep')).toBeInTheDocument();
    expect(screen.getByText('35m')).toBeInTheDocument();
    expect(screen.getByText('25m')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /confirm/i }));
    await user.click(screen.getByRole('button', { name: /correct/i }));
    await user.click(screen.getByRole('button', { name: /on a break/i }));
    await user.click(screen.getByRole('button', { name: /reply by voice/i }));
    Object.values(h).forEach((fn) => expect(fn).toHaveBeenCalledOnce());
  });
});

describe('OutcomesCard', () => {
  it('shows at most three outcomes and toggles them', async () => {
    const onToggle = vi.fn();
    render(
      <OutcomesCard
        outcomes={[...outcomes, { id: 'o4', title: 'Fourth', done: false }]}
        projects={projects}
        onToggle={onToggle}
        onAdd={vi.fn()}
      />,
    );
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(3);
    expect(screen.queryByText('Fourth')).not.toBeInTheDocument();
    await userEvent.click(boxes[0]!);
    expect(onToggle).toHaveBeenCalledWith('o1', true);
  });
});

describe('TodayStats', () => {
  it('uses "plan match" wording and never "productive"', () => {
    const { container } = render(
      <TooltipProvider>
        <TodayStats stats={{ planMatch: 0.83, coverage: 0.75, careerShare: 0.62 }} />
      </TooltipProvider>,
    );
    expect(container.textContent).toMatch(/plan match\s*83%.*coverage\s*75%.*career\s*62%/);
    expect(container.textContent?.toLowerCase()).not.toContain('productiv');
  });
});
