import { CheckCircle2, Circle, Plus } from 'lucide-react';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { Meter } from '../ui/progress';
import { ProjectChip } from '../common/ProjectChip';
import { findProject } from '../../lib/projects';
import { formatMinutes } from '../../lib/format';
import { cn } from '../../lib/utils';
import type { GoalVM, ProjectRef } from '../../types';

export interface GoalCardProps {
  goal: GoalVM;
  projects: ProjectRef[];
  onOpen: (id: string) => void;
  onLogProgress: (id: string) => void;
  onTaskClick?: (taskId: string) => void;
  className?: string;
}

export function GoalResult({ goal }: { goal: GoalVM }) {
  if (goal.kind === 'numeric') {
    const cur = goal.currentValue ?? 0;
    const tgt = goal.targetValue ?? 0;
    return (
      <div data-testid="goal-result-bar" data-value={tgt > 0 ? cur / tgt : ''}>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-xs text-muted-foreground">Result</span>
          <span className="tabular text-sm">
            <span className="text-lg font-semibold">{cur}</span>
            <span className="text-muted-foreground">
              {' '}
              / {tgt} {goal.unit}
            </span>
          </span>
        </div>
        <Meter className="mt-1.5 h-2" value={cur} max={tgt} label={`${cur} of ${tgt} ${goal.unit ?? ''}`} />
      </div>
    );
  }
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">Result</span>
        <span
          className={cn(
            'inline-flex items-center gap-1.5 text-sm font-medium',
            goal.done ? 'text-success' : 'text-muted-foreground',
          )}
        >
          {goal.done ? <CheckCircle2 className="size-4" /> : <Circle className="size-4" />}
          {goal.done ? 'Done' : 'Not done yet'}
        </span>
      </div>
      {goal.indicators.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1.5" aria-label="Leading indicators this week">
          {goal.indicators.map((ind) => (
            <li
              key={ind.id}
              data-testid="goal-indicator"
              data-name={ind.name}
              data-actual={ind.thisWeek}
              data-target={ind.weeklyTarget}
              className="grid grid-cols-[minmax(0,1fr)_5rem_2.5rem] items-center gap-2 text-xs"
            >
              <span className="truncate text-muted-foreground">{ind.name}</span>
              <Meter
                value={ind.thisWeek}
                max={ind.weeklyTarget}
                label={`${ind.name}: ${ind.thisWeek} of ${ind.weeklyTarget} this week`}
              />
              <span className="tabular text-right">
                {ind.thisWeek}/{ind.weeklyTarget}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function EffortVsCommit({ effortMin, commitMin }: { effortMin: number; commitMin: number }) {
  const over = effortMin >= commitMin;
  return (
    <div data-testid="goal-effort" data-minutes={effortMin} data-commit={commitMin}>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-muted-foreground">Effort this week</span>
        <span className="tabular">
          <span className={cn('font-medium', over ? 'text-foreground' : 'text-foreground')}>
            {formatMinutes(effortMin)}
          </span>
          <span className="text-muted-foreground"> of {formatMinutes(commitMin)} committed</span>
        </span>
      </div>
      <Meter
        className="mt-1.5"
        barClassName="bg-project/60"
        value={effortMin}
        max={Math.max(commitMin, effortMin)}
        marker={commitMin / Math.max(commitMin, effortMin)}
        label={`Effort ${formatMinutes(effortMin)} of ${formatMinutes(commitMin)} committed`}
      />
    </div>
  );
}

export function GoalCard({ goal, projects, onOpen, onLogProgress, onTaskClick, className }: GoalCardProps) {
  const p = findProject(projects, goal.projectId);
  return (
    <Card
      data-testid="goal-card"
      data-id={goal.id}
      data-kind={goal.kind}
      data-project={p?.colorKey ?? 'unknown'}
      className={cn('flex flex-col gap-4 p-4', className)}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => onOpen(goal.id)}
            className="rounded-sm text-left text-[15px] font-semibold leading-snug outline-none hover:underline hover:underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
          >
            {goal.title}
          </button>
          <div className="mt-1">
            <ProjectChip
              projects={projects}
              projectId={goal.projectId}
              suffix={goal.deadlineLabel ? `by ${goal.deadlineLabel}` : undefined}
              className="text-xs"
            />
          </div>
        </div>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => onLogProgress(goal.id)}
          data-testid="goal-log-progress"
          aria-label={`Log progress for ${goal.title}`}
        >
          <Plus /> Log
        </Button>
      </div>
      <GoalResult goal={goal} />
      <EffortVsCommit effortMin={goal.effortMin} commitMin={goal.weeklyCommitMin} />
      <div className="border-t border-border pt-3">
        <p className="text-[11px] font-medium uppercase tracking-wider text-faint-foreground">
          Open tasks · {goal.openTasks.length}
        </p>
        {goal.openTasks.length ? (
          <ul className="mt-1.5 flex flex-col">
            {goal.openTasks.slice(0, 3).map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => onTaskClick?.(t.id)}
                  className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left text-[13px] outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Circle className="size-3.5 shrink-0 text-faint-foreground" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{t.title}</span>
                  {t.estimateMin ? (
                    <span className="tabular text-xs text-faint-foreground">
                      {formatMinutes(t.estimateMin)}
                    </span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1.5 text-xs text-muted-foreground">No open tasks — add the next step.</p>
        )}
      </div>
    </Card>
  );
}
