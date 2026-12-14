import { AlertTriangle, ArrowRight, Minus, Plus, Sparkles } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { ProjectDot } from '../../components/common/ProjectChip';
import { findProject } from '../../lib/projects';
import { cn } from '../../lib/utils';
import type { ProjectRef } from '../../types';
import type { Proposal } from './store';

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Preview of a schedule proposal: diff rows, problems, planned career share vs target, Apply / Discard. */
export function ProposalPanel({
  proposal,
  actor,
  projects,
  applying,
  onApply,
  onDiscard,
  onDropProblems,
}: {
  proposal: Proposal;
  actor: string | null;
  projects: ProjectRef[];
  applying: boolean;
  onApply: () => void;
  onDiscard: () => void;
  onDropProblems: () => void;
}) {
  const blocking = proposal.errors.filter((e) => !(e.code === 'locked' && e.confirmable));
  const canApply = proposal.changeCount > 0 && blocking.length === 0 && !applying;
  const share = proposal.careerShare;
  const title =
    proposal.source === 'template'
      ? 'Fill from template'
      : actor === 'ai' || actor === 'mcp'
        ? 'AI proposal'
        : 'Proposal';
  const rows = [
    ...proposal.created.map((c) => ({
      key: c.ref,
      op: 'create' as const,
      title: c.title,
      projectId: c.projectId,
      when: `${c.localDate.slice(5)} ${c.localStart}–${c.localEnd}`,
      before: null as string | null,
    })),
    ...proposal.moved.map((m) => ({
      key: m.id,
      op: 'move' as const,
      title: m.after.title,
      projectId: m.after.projectId,
      when: `${m.after.localStart}–${m.after.localEnd}`,
      before: `${m.before.localStart}–${m.before.localEnd}`,
    })),
    ...proposal.deleted.map((d) => ({
      key: d.id,
      op: 'delete' as const,
      title: d.title,
      projectId: d.projectId,
      when: `${d.localStart}–${d.localEnd}`,
      before: null,
    })),
  ];
  return (
    <div
      role="region"
      aria-label="Schedule proposal"
      data-testid="proposal-diff"
      className="border-b border-ai/25 bg-ai-soft px-4 py-3"
    >
      <div className="flex flex-wrap items-center gap-3">
        <Sparkles className="size-4 text-ai" aria-hidden />
        <p className="min-w-0 flex-1 text-sm">
          <span className="font-medium text-foreground">{title}</span>
          <span className="text-muted-foreground"> · {proposal.summary}</span>
          <span
            className="ml-2 text-xs text-faint-foreground"
            data-testid="proposal-count"
            data-value={proposal.changeCount}
          >
            {proposal.changeCount} change{proposal.changeCount === 1 ? '' : 's'}
          </span>
        </p>
        <span
          data-testid="proposal-career-share"
          data-value={share.share === null ? '' : (share.share * 100).toFixed(2)}
          data-target={share.target}
          className={cn(
            'rounded-full border px-2 py-0.5 text-xs tabular',
            share.belowTarget ? 'border-warning/40 text-warning' : 'border-border text-muted-foreground',
          )}
          title="Career share of the planned week (work blocks, breaks excluded)"
        >
          Career {share.share === null ? '—' : pct(share.share)} / target {pct(share.target)}
        </span>
        <Button size="sm" variant="ghost" onClick={onDiscard} data-testid="proposal-discard">
          Discard
        </Button>
        <Button size="sm" onClick={onApply} disabled={!canApply} data-testid="proposal-apply">
          Apply{proposal.changeCount ? ` ${proposal.changeCount}` : ''}
        </Button>
      </div>

      {share.warning && (
        <p
          className="mt-2 flex items-center gap-1.5 text-xs text-warning"
          data-testid="proposal-career-warning"
        >
          <AlertTriangle className="size-3.5" aria-hidden /> {share.warning}
        </p>
      )}

      {proposal.errors.length > 0 && (
        <div className="mt-2 rounded-md border border-danger/30 bg-danger/8 px-3 py-2 text-xs">
          <ul className="space-y-0.5">
            {proposal.errors.map((e, i) => (
              <li key={i} data-testid="proposal-error" data-code={e.code} className="text-danger">
                {e.message}
                {e.code === 'locked' && e.confirmable ? ' (you will be asked to confirm)' : ''}
              </li>
            ))}
          </ul>
          {blocking.length > 0 && proposal.changeCount > 0 && (
            <Button
              size="xs"
              variant="ghost"
              className="mt-1"
              onClick={onDropProblems}
              data-testid="proposal-drop-problems"
            >
              Apply without the problem changes
            </Button>
          )}
        </div>
      )}

      {rows.length > 0 && (
        <ul className="mt-2 grid max-h-44 gap-0.5 overflow-y-auto text-[13px] sm:grid-cols-2">
          {rows.map((r) => {
            const p = findProject(projects, r.projectId);
            const Icon = r.op === 'create' ? Plus : r.op === 'move' ? ArrowRight : Minus;
            return (
              <li
                key={`${r.op}:${r.key}`}
                data-testid="proposal-row"
                data-op={r.op}
                className="flex items-center gap-2"
              >
                <Icon
                  className={cn(
                    'size-3.5 shrink-0',
                    r.op === 'create' ? 'text-success' : r.op === 'move' ? 'text-info' : 'text-danger',
                  )}
                  aria-label={r.op}
                />
                <ProjectDot colorKey={p?.colorKey ?? 'unknown'} />
                <span
                  className={cn(
                    'min-w-0 flex-1 truncate',
                    r.op === 'delete' && 'line-through text-muted-foreground',
                  )}
                >
                  {r.title}
                </span>
                <span className="tabular shrink-0 text-xs text-muted-foreground">
                  {r.before && <span className="mr-1 line-through">{r.before}</span>}
                  {r.when}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
