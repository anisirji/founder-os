import { Check, Coffee, Mic, PencilLine, Square } from 'lucide-react';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Card, Eyebrow } from '../ui/card';
import { ProjectDot } from '../common/ProjectChip';
import { findProject } from '../../lib/projects';
import { formatMinutes, formatTimeRange } from '../../lib/format';
import { cn } from '../../lib/utils';
import type { CheckInVM, ProjectRef } from '../../types';

export interface CheckInCardProps {
  checkIn: CheckInVM;
  projects: ProjectRef[];
  onConfirm: () => void;
  onCorrect: () => void;
  onBreak: () => void;
  onVoice: () => void;
  /** While a voice reply is being recorded the voice button becomes "Stop". */
  voiceState?: 'idle' | 'recording' | 'processing';
  className?: string;
}

/** Recorded vs untracked split of the check-in period. */
export function PeriodBar({
  recordedMin,
  untrackedMin,
  colorKey,
  className,
}: {
  recordedMin: number;
  untrackedMin: number;
  colorKey: string;
  className?: string;
}) {
  const total = Math.max(1, recordedMin + untrackedMin);
  return (
    <div
      className={cn('flex h-2 w-full overflow-hidden rounded-full bg-surface-3', className)}
      data-project={colorKey}
      aria-hidden
    >
      <div className="src-timer h-full" style={{ width: `${(recordedMin / total) * 100}%` }} />
      <div className="src-unknown h-full flex-1" />
    </div>
  );
}

export function CheckInCard({
  checkIn,
  projects,
  onConfirm,
  onCorrect,
  onBreak,
  onVoice,
  voiceState = 'idle',
  className,
}: CheckInCardProps) {
  const planned = checkIn.planned ? findProject(projects, checkIn.planned.projectId) : undefined;
  const period = formatTimeRange(new Date(checkIn.periodStart), new Date(checkIn.periodEnd));
  return (
    <Card className={cn('p-5', className)} role="region" aria-label={`Check-in ${checkIn.dueLabel}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Eyebrow>Check-in {checkIn.dueLabel}</Eyebrow>
        <span className="tabular text-xs text-faint-foreground">{period}</span>
        {checkIn.catchUp ? <Badge tone="warning">Catch-up after sleep</Badge> : null}
      </div>

      <dl className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm">
        <div className="flex min-w-0 items-center gap-1.5">
          <dt className="text-muted-foreground">Planned:</dt>
          <dd className="flex min-w-0 items-center gap-1.5 font-medium">
            {checkIn.planned ? (
              <>
                <ProjectDot colorKey={planned?.colorKey ?? 'unknown'} />
                <span className="truncate">{checkIn.planned.title}</span>
              </>
            ) : (
              <span className="text-muted-foreground">nothing planned</span>
            )}
          </dd>
        </div>
        <div className="flex items-center gap-1.5">
          <dt className="text-muted-foreground">Recorded</dt>
          <dd className="tabular font-medium">{formatMinutes(checkIn.recordedMin)}</dd>
        </div>
        <div className="flex items-center gap-1.5">
          <dt className="text-muted-foreground">Untracked</dt>
          <dd className={cn('tabular font-medium', checkIn.untrackedMin > 0 && 'text-warning')}>
            {formatMinutes(checkIn.untrackedMin)}
          </dd>
        </div>
      </dl>

      <PeriodBar
        className="mt-3"
        recordedMin={checkIn.recordedMin}
        untrackedMin={checkIn.untrackedMin}
        colorKey={planned?.colorKey ?? 'unknown'}
      />

      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={onConfirm}>
          <Check /> Confirm
        </Button>
        <Button variant="secondary" onClick={onCorrect}>
          <PencilLine /> Correct
        </Button>
        <Button variant="secondary" onClick={onBreak}>
          <Coffee /> On a break
        </Button>
        <Button
          variant={voiceState === 'recording' ? 'destructive' : 'ghost'}
          onClick={onVoice}
          disabled={voiceState === 'processing'}
          aria-pressed={voiceState === 'recording'}
        >
          {voiceState === 'recording' ? <Square /> : <Mic />}
          {voiceState === 'recording'
            ? 'Stop & send'
            : voiceState === 'processing'
              ? 'Transcribing…'
              : 'Reply by voice'}
        </Button>
      </div>
    </Card>
  );
}
