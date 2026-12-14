import type { ReactNode } from 'react';
import { Check, Plus } from 'lucide-react';
import { Button } from '../ui/button';
import { Card, Eyebrow } from '../ui/card';
import { findProject } from '../../lib/projects';
import { cn } from '../../lib/utils';
import type { OutcomeVM, ProjectRef } from '../../types';

export const MAX_OUTCOMES = 3;

export interface OutcomesCardProps {
  outcomes: OutcomeVM[];
  projects: ProjectRef[];
  onToggle: (id: string, done: boolean) => void;
  onAdd: () => void;
  className?: string;
  children?: ReactNode;
}

export function OutcomesCard({
  outcomes,
  projects,
  onToggle,
  onAdd,
  className,
  children,
}: OutcomesCardProps) {
  const shown = outcomes.slice(0, MAX_OUTCOMES);
  return (
    <Card className={cn('p-5', className)}>
      <div className="flex items-center justify-between">
        <Eyebrow>Today's outcomes</Eyebrow>
        <span className="text-[11px] text-faint-foreground">
          {shown.filter((o) => o.done).length}/{shown.length || MAX_OUTCOMES}
        </span>
      </div>
      {shown.length === 0 ? (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-dashed border-border-strong/60 px-3 py-2.5">
          <p className="text-sm text-muted-foreground">
            Pick up to three results that would make today a good day.
          </p>
          <Button size="sm" variant="secondary" onClick={onAdd}>
            <Plus /> Add outcome
          </Button>
        </div>
      ) : (
        <ul className="mt-3 grid gap-2 sm:grid-cols-3">
          {shown.map((o) => {
            const p = findProject(projects, o.projectId);
            return (
              <li key={o.id} data-project={p?.colorKey ?? 'unknown'}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={o.done}
                  onClick={() => onToggle(o.id, !o.done)}
                  className={cn(
                    'flex w-full items-start gap-2.5 rounded-lg border border-border bg-surface-2/60 px-3 py-2.5 text-left text-sm outline-none transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring',
                    o.done && 'border-transparent bg-transparent',
                  )}
                >
                  <span
                    className={cn(
                      'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-[5px] border-[1.5px] border-project/70 transition-colors',
                      o.done && 'border-project bg-project text-project-fg',
                    )}
                    aria-hidden
                  >
                    {o.done && <Check className="size-3" strokeWidth={3} />}
                  </span>
                  <span
                    className={cn(
                      'leading-snug',
                      o.done && 'text-muted-foreground line-through decoration-faint-foreground',
                    )}
                  >
                    {o.title}
                  </span>
                </button>
              </li>
            );
          })}
          {shown.length < MAX_OUTCOMES && (
            <li>
              <button
                type="button"
                onClick={onAdd}
                className="flex h-full min-h-10 w-full items-center gap-2 rounded-lg border border-dashed border-border-strong/60 px-3 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Plus className="size-3.5" /> Add outcome
              </button>
            </li>
          )}
        </ul>
      )}
      {children}
    </Card>
  );
}
