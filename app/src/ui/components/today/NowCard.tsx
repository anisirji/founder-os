import { Check, Pause, Play, Repeat2, Timer } from 'lucide-react';
import { Button } from '../ui/button';
import { Card, Eyebrow } from '../ui/card';
import { Kbd } from '../ui/kbd';
import { ProjectChip } from '../common/ProjectChip';
import { EmptyState } from '../common/EmptyState';
import { findProject } from '../../lib/projects';
import { formatElapsed, formatMinutes } from '../../lib/format';
import { cn } from '../../lib/utils';
import type { NowTaskVM, ProjectRef } from '../../types';

export interface NowCardProps {
  task: NowTaskVM | null;
  projects: ProjectRef[];
  onPause: () => void;
  onResume: () => void;
  onComplete: () => void;
  onSwitchTask: () => void;
  /** Empty state action ("Start next task") */
  onStartNext?: () => void;
  className?: string;
}

export function NowCard({
  task,
  projects,
  onPause,
  onResume,
  onComplete,
  onSwitchTask,
  onStartNext,
  className,
}: NowCardProps) {
  if (!task) {
    return (
      <Card className={cn('p-5', className)}>
        <Eyebrow>Now</Eyebrow>
        <EmptyState
          compact
          className="mt-3 border-none"
          icon={Timer}
          sentence="Nothing is running, so this hour is not being recorded yet."
          actionLabel="Start next task"
          onAction={onStartNext ?? (() => {})}
        />
      </Card>
    );
  }

  const project = findProject(projects, task.projectId);
  const running = task.state === 'running';
  const elapsedMin = task.elapsedSec / 60;
  const est = task.estimateMin;
  const over = est != null && elapsedMin > est;
  const ratio = est ? Math.min(1, elapsedMin / est) : 0;

  return (
    <Card
      data-project={project?.colorKey ?? 'unknown'}
      aria-label={`Now: ${task.title}`}
      role="region"
      className={cn('relative overflow-hidden p-5', className)}
    >
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-project/10 to-transparent"
        aria-hidden
      />
      <div className="relative flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Eyebrow>Now</Eyebrow>
          <span
            className={cn(
              'inline-flex items-center gap-1.5 text-[11px] font-medium',
              running ? 'text-project' : 'text-warning',
            )}
          >
            <span
              className={cn('size-1.5 rounded-full', running ? 'bg-project animate-pulse' : 'bg-warning')}
              aria-hidden
            />
            {running ? 'Recording' : 'Paused'}
          </span>
        </div>
        <ProjectChip projects={projects} projectId={task.projectId} suffix={task.goalTitle} />
      </div>

      <div className="relative mt-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <h2 className="min-w-0 text-xl font-semibold tracking-tight text-foreground">{task.title}</h2>
        <div
          className="flex items-baseline gap-1.5 tabular"
          aria-label={`Elapsed ${formatElapsed(task.elapsedSec)}${est ? ` of ${formatMinutes(est)}` : ''}`}
        >
          <span className={cn('text-[11px]', running ? 'text-project' : 'text-faint-foreground')} aria-hidden>
            {running ? '▶' : '❚❚'}
          </span>
          <span className={cn('text-2xl font-semibold tracking-tight', over && 'text-warning')}>
            {formatElapsed(task.elapsedSec)}
          </span>
          {est != null && <span className="text-sm text-muted-foreground">/ {formatMinutes(est)}</span>}
        </div>
      </div>

      {task.doneWhen ? (
        <p className="relative mt-1.5 text-sm text-muted-foreground">
          <span className="text-faint-foreground">Done when:</span> {task.doneWhen}
        </p>
      ) : null}

      {est != null && (
        <div className="relative mt-4 h-1 overflow-hidden rounded-full bg-surface-3" aria-hidden>
          <div
            className={cn('h-full rounded-full', over ? 'bg-warning' : 'bg-project')}
            style={{ width: `${ratio * 100}%` }}
          />
        </div>
      )}

      <div className="relative mt-4 flex flex-wrap items-center gap-2">
        {running ? (
          <Button variant="secondary" onClick={onPause} aria-keyshortcuts="Space">
            <Pause /> Pause <Kbd keys={['Space']} className="ml-1" />
          </Button>
        ) : (
          <Button variant="secondary" onClick={onResume} aria-keyshortcuts="Space">
            <Play /> Resume <Kbd keys={['Space']} className="ml-1" />
          </Button>
        )}
        <Button onClick={onComplete}>
          <Check /> Complete
        </Button>
        <Button variant="ghost" onClick={onSwitchTask}>
          <Repeat2 /> Switch task
        </Button>
      </div>
    </Card>
  );
}
