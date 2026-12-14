import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { InboxList } from '@ui/components/inbox/InboxList';
import { ExtractionCard } from '@ui/components/inbox/ExtractionCard';
import { CommandPalette } from '@ui/components/palette/CommandPalette';
import { ToolResultChip } from '@ui/components/ai/ToolResultChip';
import { ProposalDiffCard } from '@ui/components/ai/ProposalDiffCard';
import { GoalCard } from '@ui/components/goals/GoalCard';
import { DEFAULT_PROJECTS as projects } from '@ui/lib/projects';
import { extractions, goals, inboxItems, paletteItems, proposalPreview } from './fixtures/mock';

describe('InboxList', () => {
  it('shows status chips with Process for new and Retry for failed / needs_key', async () => {
    const onProcess = vi.fn();
    const onRetry = vi.fn();
    render(<InboxList items={inboxItems} onSelect={vi.fn()} onProcess={onProcess} onRetry={onRetry} />);
    for (const label of ['Ready to review', 'Processing', 'New', 'Needs key', 'Failed', 'Done'])
      expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /retry/i })).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: /process/i }));
    expect(onProcess).toHaveBeenCalledWith('i3');
    await userEvent.click(screen.getAllByRole('button', { name: /retry/i })[0]!);
    expect(onRetry).toHaveBeenCalledWith('i4');
  });
});

describe('ExtractionCard', () => {
  it('accepts, rejects and edits a proposed extraction', async () => {
    const user = userEvent.setup();
    const h = { onAccept: vi.fn(), onReject: vi.fn(), onEdit: vi.fn() };
    render(<ExtractionCard extraction={extractions[0]!} projects={projects} {...h} />);
    await user.click(screen.getByRole('button', { name: /accept/i }));
    await user.click(screen.getByRole('button', { name: /reject/i }));
    expect(h.onAccept).toHaveBeenCalledWith('e1');
    expect(h.onReject).toHaveBeenCalledWith('e1');
    await user.click(screen.getByRole('button', { name: /edit/i }));
    const title = screen.getByLabelText('Title');
    await user.clear(title);
    await user.type(title, 'Fix OTP login');
    await user.click(screen.getByRole('button', { name: /save & accept/i }));
    expect(h.onEdit).toHaveBeenCalledWith('e1', {
      title: 'Fix OTP login',
      projectId: 'learning',
      estimateMin: 90,
    });
  });
  it('hides actions once accepted', () => {
    render(
      <ExtractionCard
        extraction={extractions[2]!}
        projects={projects}
        onAccept={vi.fn()}
        onReject={vi.fn()}
        onEdit={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: /^accept$/i })).not.toBeInTheDocument();
    expect(screen.getByText(/Created Block/)).toBeInTheDocument();
  });
});

describe('CommandPalette', () => {
  it('filters items, shows the local parse and falls back to Ask AI', async () => {
    const user = userEvent.setup();
    const onAskAI = vi.fn();
    const onRunParsed = vi.fn();
    render(
      <CommandPalette
        inline
        open
        onOpenChange={vi.fn()}
        items={paletteItems}
        projects={projects}
        parse={(q) =>
          q.startsWith('add task')
            ? { action: 'Create task', parts: ['Fix login', '90m'], projectId: 'learning' }
            : null
        }
        onSelect={vi.fn()}
        onRunParsed={onRunParsed}
        onAskAI={onAskAI}
      />,
    );
    const input = screen.getByRole('combobox');
    await user.type(input, 'add task fix login');
    expect(screen.getByText('Create task')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(onRunParsed).toHaveBeenCalledWith(
      'add task fix login',
      expect.objectContaining({ action: 'Create task' }),
    );
    await user.clear(input);
    await user.type(input, 'why was tuesday off plan');
    await user.click(screen.getByText(/Ask AI:/));
    expect(onAskAI).toHaveBeenCalledWith('why was tuesday off plan');
  });
});

describe('AI chips & diff card', () => {
  it('Undo calls back with the tool result id', async () => {
    const onUndo = vi.fn();
    render(
      <ToolResultChip
        result={{ id: 'tr1', label: 'Created task', status: 'done', undoable: true }}
        onUndo={onUndo}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /undo/i }));
    expect(onUndo).toHaveBeenCalledWith('tr1');
  });
  it('diff card applies only unlocked changes', async () => {
    const onApply = vi.fn();
    render(
      <ProposalDiffCard
        proposal={proposalPreview}
        projects={projects}
        onApply={onApply}
        onDiscard={vi.fn()}
      />,
    );
    expect(screen.getByText(/fixed, unchanged/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Apply 4 changes' }));
    expect(onApply).toHaveBeenCalledWith('pp1');
  });
});

describe('GoalCard', () => {
  it('renders numeric result and effort vs commit', () => {
    render(<GoalCard goal={goals[1]!} projects={projects} onOpen={vi.fn()} onLogProgress={vi.fn()} />);
    expect(screen.getByRole('meter', { name: '38 of 60 students' })).toBeInTheDocument();
    expect(screen.getByText(/of 4h committed/)).toBeInTheDocument();
  });
  it('renders binary indicators', () => {
    render(<GoalCard goal={goals[0]!} projects={projects} onOpen={vi.fn()} onLogProgress={vi.fn()} />);
    const list = screen.getByRole('list', { name: /leading indicators/i });
    expect(within(list).getByText('Applications')).toBeInTheDocument();
    expect(screen.getByText('Not done yet')).toBeInTheDocument();
  });
});
