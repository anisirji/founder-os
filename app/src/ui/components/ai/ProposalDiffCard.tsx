import { ArrowRight, Lock, Minus, Pencil, Plus } from 'lucide-react';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { ProjectDot } from '../common/ProjectChip';
import { findProject } from '../../lib/projects';
import { cn } from '../../lib/utils';
import type { DiffChangeVM, ProjectRef, ProposalPreviewVM } from '../../types';

const OP: Record<DiffChangeVM['op'], { Icon: typeof Plus; label: string; cls: string }> = {
  add: { Icon: Plus, label: 'Add', cls: 'text-success bg-success/10' },
  move: { Icon: ArrowRight, label: 'Move', cls: 'text-info bg-info/10' },
  remove: { Icon: Minus, label: 'Remove', cls: 'text-danger bg-danger/10' },
  update: { Icon: Pencil, label: 'Change', cls: 'text-warning bg-warning/10' },
};

export interface ProposalDiffCardProps {
  proposal: ProposalPreviewVM;
  projects: ProjectRef[];
  onApply: (id: string) => void;
  onDiscard: (id: string) => void;
  onPreviewOnTimeline?: (id: string) => void;
}

/** Confirmation preview for AI bulk changes (SPEC §6.4: >3 entities always preview first). */
export function ProposalDiffCard({
  proposal,
  projects,
  onApply,
  onDiscard,
  onPreviewOnTimeline,
}: ProposalDiffCardProps) {
  const pending = proposal.status === 'pending';
  return (
    <div
      data-testid="proposal-diff"
      data-id={proposal.id}
      data-state={proposal.status}
      className="overflow-hidden rounded-lg border border-border bg-surface"
      role="group"
      aria-label={`Preview: ${proposal.title}`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border bg-surface-2/60 px-3 py-2">
        <span className="text-xs font-medium">
          {proposal.title}{' '}
          <span
            className="text-faint-foreground"
            data-testid="proposal-count"
            data-value={proposal.changes.length}
          >
            · {proposal.changes.length} changes
          </span>
        </span>
        {pending ? (
          <Badge tone="ai">Needs confirmation</Badge>
        ) : (
          <Badge tone={proposal.status === 'applied' ? 'success' : 'neutral'}>
            {proposal.status === 'applied' ? 'Applied' : 'Discarded'}
          </Badge>
        )}
      </div>
      <ul className="divide-y divide-border">
        {proposal.changes.map((c) => {
          const op = OP[c.op];
          const p = findProject(projects, c.projectId);
          return (
            <li
              key={c.id}
              className={cn('flex items-center gap-2.5 px-3 py-2 text-[13px]', c.locked && 'opacity-60')}
            >
              <span
                className={cn('flex size-5 shrink-0 items-center justify-center rounded', op.cls)}
                aria-label={op.label}
                role="img"
              >
                <op.Icon className="size-3" />
              </span>
              <ProjectDot colorKey={p?.colorKey ?? 'unknown'} />
              <span
                className={cn(
                  'min-w-0 flex-1 truncate',
                  c.op === 'remove' && 'line-through text-muted-foreground',
                )}
              >
                {c.title}
              </span>
              {c.locked ? (
                <span className="flex items-center gap-1 text-xs text-faint-foreground">
                  <Lock className="size-3" /> fixed, unchanged
                </span>
              ) : (
                <span className="tabular flex shrink-0 items-center gap-1 text-xs">
                  {c.before && (
                    <span
                      className={cn(
                        'text-muted-foreground',
                        c.after && 'line-through decoration-faint-foreground',
                      )}
                    >
                      {c.before}
                    </span>
                  )}
                  {c.before && c.after && (
                    <ArrowRight className="size-3 text-faint-foreground" aria-label="to" />
                  )}
                  {c.after && <span className="font-medium text-foreground">{c.after}</span>}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {pending && (
        <div className="flex items-center gap-1.5 border-t border-border px-3 py-2">
          {onPreviewOnTimeline && (
            <Button size="xs" variant="ghost" onClick={() => onPreviewOnTimeline(proposal.id)}>
              Show on timeline
            </Button>
          )}
          <div className="ml-auto flex gap-1.5">
            <Button
              size="sm"
              variant="ghost"
              data-testid="proposal-discard"
              onClick={() => onDiscard(proposal.id)}
            >
              Discard
            </Button>
            <Button size="sm" data-testid="proposal-apply" onClick={() => onApply(proposal.id)}>
              Apply {proposal.changes.filter((c) => !c.locked).length} changes
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
