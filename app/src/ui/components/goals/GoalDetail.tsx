import { ArrowLeft, Check, Plus } from 'lucide-react';
import { Button } from '../ui/button';
import { Card, Eyebrow } from '../ui/card';
import { ProjectChip } from '../common/ProjectChip';
import { EffortVsCommit, GoalResult } from './GoalCard';
import { findProject } from '../../lib/projects';
import { formatMinutes } from '../../lib/format';
import { cn } from '../../lib/utils';
import type {
  ActivityRowVM,
  GoalMilestoneVM,
  GoalProgressEntryVM,
  GoalVM,
  ProjectRef,
  WeeklyEffortVM,
} from '../../types';

export interface GoalDetailProps {
  goal: GoalVM;
  projects: ProjectRef[];
  milestones: GoalMilestoneVM[];
  progress: GoalProgressEntryVM[];
  weeklyEffort: WeeklyEffortVM[];
  activity: ActivityRowVM[];
  onBack: () => void;
  onLogProgress: () => void;
  onToggleMilestone: (id: string, done: boolean) => void;
  onEvidenceClick?: (entryId: string) => void;
  onActivityClick?: (id: string) => void;
}

/** Weekly effort bars with the weekly commit as a reference line (dependency-free; swap for Recharts if wanted). */
export function EffortChart({ weeks, commitMin }: { weeks: WeeklyEffortVM[]; commitMin: number }) {
  const max = Math.max(commitMin, ...weeks.map((w) => w.minutes), 1) * 1.1;
  return (
    <figure aria-label="Effort per week" className="flex flex-col gap-2">
      <div className="relative flex h-36 items-end gap-3 border-b border-border px-1">
        <div
          className="absolute inset-x-0 border-t border-dashed border-foreground/40"
          style={{ bottom: `${(commitMin / max) * 100}%` }}
          aria-hidden
        >
          <span className="absolute -top-4 right-0 text-[10px] text-muted-foreground">
            commit {formatMinutes(commitMin)}
          </span>
        </div>
        {weeks.map((w, i) => (
          <div
            key={w.weekLabel}
            className="flex flex-1 flex-col items-center justify-end gap-1"
            style={{ height: '100%' }}
          >
            <span className="tabular text-[10px] text-muted-foreground">{formatMinutes(w.minutes)}</span>
            <div
              className={cn(
                'w-full max-w-10 rounded-t-[4px]',
                i === weeks.length - 1 ? 'bg-project/55' : 'bg-project',
              )}
              style={{ height: `${(w.minutes / max) * 100}%` }}
              title={`${w.weekLabel}: ${formatMinutes(w.minutes)}`}
            />
          </div>
        ))}
      </div>
      <div className="flex gap-3 px-1">
        {weeks.map((w) => (
          <span key={w.weekLabel} className="flex-1 text-center text-[10px] text-faint-foreground">
            {w.weekLabel}
          </span>
        ))}
      </div>
    </figure>
  );
}

export function GoalDetail({
  goal,
  projects,
  milestones,
  progress,
  weeklyEffort,
  activity,
  onBack,
  onLogProgress,
  onToggleMilestone,
  onEvidenceClick,
  onActivityClick,
}: GoalDetailProps) {
  const p = findProject(projects, goal.projectId);
  return (
    <div data-project={p?.colorKey ?? 'unknown'} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Button size="xs" variant="ghost" onClick={onBack} className="-ml-2 mb-1">
            <ArrowLeft /> Goals
          </Button>
          <h2 className="text-xl font-semibold tracking-tight">{goal.title}</h2>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <ProjectChip
              projects={projects}
              projectId={goal.projectId}
              suffix={goal.deadlineLabel ? `by ${goal.deadlineLabel}` : undefined}
            />
            {goal.outcomeDefinition ? (
              <span className="text-sm text-muted-foreground">Outcome: {goal.outcomeDefinition}</span>
            ) : null}
          </div>
        </div>
        <Button onClick={onLogProgress} data-testid="goal-log-progress">
          <Plus /> Log progress
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <Card className="flex flex-col gap-4 p-4">
          <GoalResult goal={goal} />
          <EffortVsCommit effortMin={goal.effortMin} commitMin={goal.weeklyCommitMin} />
          <div>
            <Eyebrow>Effort per week</Eyebrow>
            <div className="mt-5">
              <EffortChart weeks={weeklyEffort} commitMin={goal.weeklyCommitMin} />
            </div>
          </div>
        </Card>
        <Card className="p-4">
          <Eyebrow>Milestones</Eyebrow>
          <ol className="mt-2 flex flex-col">
            {milestones.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={m.done}
                  onClick={() => onToggleMilestone(m.id, !m.done)}
                  className="flex w-full items-center gap-2.5 rounded-md px-1.5 py-1.5 text-left text-sm outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span
                    className={cn(
                      'flex size-4 items-center justify-center rounded-full border-[1.5px] border-project/70',
                      m.done && 'border-project bg-project text-project-fg',
                    )}
                    aria-hidden
                  >
                    {m.done && <Check className="size-2.5" strokeWidth={3.5} />}
                  </span>
                  <span className={cn('flex-1', m.done && 'text-muted-foreground line-through')}>
                    {m.title}
                  </span>
                  {m.dueLabel ? <span className="text-xs text-faint-foreground">{m.dueLabel}</span> : null}
                </button>
              </li>
            ))}
          </ol>
          <div className="mt-4">
            <Eyebrow>Progress log</Eyebrow>
            <ul className="mt-2 flex flex-col divide-y divide-border">
              {progress.map((e) => (
                <li key={e.id} className="flex items-baseline gap-3 py-2 text-sm">
                  <span className="w-20 shrink-0 text-xs text-faint-foreground">{e.dateLabel}</span>
                  <span className="tabular w-10 shrink-0 font-medium text-success">
                    {e.delta > 0 ? `+${e.delta}` : e.delta}
                  </span>
                  <span className="min-w-0 flex-1 text-muted-foreground">
                    {e.note ?? '—'}
                    {e.evidenceLabel ? (
                      <button
                        type="button"
                        onClick={() => onEvidenceClick?.(e.id)}
                        className="ml-2 rounded-sm text-xs text-faint-foreground underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {e.evidenceLabel}
                      </button>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </Card>
      </div>

      <Card className="p-4">
        <Eyebrow>Related activity</Eyebrow>
        <ul className="mt-2 flex flex-col">
          {activity.map((a) => {
            const ap = findProject(projects, a.projectId);
            return (
              <li key={a.id}>
                <button
                  type="button"
                  onClick={() => onActivityClick?.(a.id)}
                  className="flex w-full items-center gap-3 rounded-md px-1.5 py-1.5 text-left text-sm outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="w-24 shrink-0 text-xs text-faint-foreground">{a.whenLabel}</span>
                  <span
                    data-project={ap?.colorKey ?? 'unknown'}
                    className={cn('h-3 w-5 shrink-0 rounded-[3px]', `src-${a.source}`)}
                    aria-label={a.source}
                    role="img"
                  />
                  <span className="min-w-0 flex-1 truncate">{a.label}</span>
                  <span className="tabular text-xs text-muted-foreground">{formatMinutes(a.minutes)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
