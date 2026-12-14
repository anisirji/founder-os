import { ArrowRight, Lock, Play } from 'lucide-react';
import { Button } from '../ui/button';
import { Card, Eyebrow } from '../ui/card';
import { ProjectDot } from '../common/ProjectChip';
import { findProject } from '../../lib/projects';
import { formatMinutes } from '../../lib/format';
import { cn } from '../../lib/utils';
import type { NextItemVM, ProjectRef } from '../../types';

export interface NextCardProps {
  item: NextItemVM | null;
  projects: ProjectRef[];
  onStart: (id: string) => void;
  onOpen?: (id: string) => void;
  /** Empty state */
  onPlanDay?: () => void;
  className?: string;
}

export function NextCard({ item, projects, onStart, onOpen, onPlanDay, className }: NextCardProps) {
  if (!item) {
    return (
      <Card className={cn('flex items-center justify-between gap-4 px-5 py-3.5', className)}>
        <div className="flex items-center gap-3">
          <Eyebrow>Next</Eyebrow>
          <span className="text-sm text-muted-foreground">Nothing else is planned today.</span>
        </div>
        <Button size="sm" variant="ai" onClick={onPlanDay}>
          Plan my day ✦
        </Button>
      </Card>
    );
  }
  const p = findProject(projects, item.projectId);
  return (
    <Card className={cn('px-5 py-3.5', className)} data-project={p?.colorKey ?? 'unknown'}>
      <div className="flex items-center gap-4">
        <Eyebrow className="w-10 shrink-0">Next</Eyebrow>
        <span className="tabular text-sm font-medium text-muted-foreground">{item.startLabel}</span>
        <button
          type="button"
          onClick={() => onOpen?.(item.id)}
          className="group flex min-w-0 flex-1 items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ProjectDot colorKey={p?.colorKey ?? 'unknown'} label={p?.name} />
          <span className="truncate text-[15px] font-medium text-foreground group-hover:underline group-hover:underline-offset-4">
            {item.title}
          </span>
          <span className="shrink-0 text-sm text-muted-foreground">({formatMinutes(item.durationMin)})</span>
          {item.kind === 'fixed' && (
            <Lock className="size-3.5 shrink-0 text-faint-foreground" aria-label="Fixed time" />
          )}
        </button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => onStart(item.id)}
          aria-label={`Start ${item.title} now`}
        >
          <Play /> Start now
        </Button>
      </div>
      {item.reason ? (
        <p className="mt-1.5 flex items-center gap-1.5 pl-14 text-xs text-faint-foreground">
          <ArrowRight className="size-3" aria-hidden /> {item.reason}
        </p>
      ) : null}
    </Card>
  );
}
