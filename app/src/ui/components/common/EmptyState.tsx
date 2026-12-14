import type { LucideIcon } from 'lucide-react';
import { Button } from '../ui/button';
import { cn } from '../../lib/utils';

export interface EmptyStateProps {
  icon?: LucideIcon;
  /** Exactly one sentence (SPEC §12.1). */
  sentence: string;
  actionLabel: string;
  onAction: () => void;
  actionShortcut?: string;
  className?: string;
  compact?: boolean;
}

export function EmptyState({
  icon: Icon,
  sentence,
  actionLabel,
  onAction,
  actionShortcut,
  className,
  compact,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border-strong/60 text-center',
        compact ? 'px-4 py-6' : 'px-6 py-10',
        className,
      )}
    >
      {Icon ? (
        <span className="flex size-9 items-center justify-center rounded-full bg-surface-2 text-muted-foreground">
          <Icon className="size-4.5" aria-hidden />
        </span>
      ) : null}
      <p className="max-w-xs text-sm text-muted-foreground">{sentence}</p>
      <Button size="sm" variant="secondary" onClick={onAction}>
        {actionLabel}
        {actionShortcut ? <span className="text-[11px] text-faint-foreground">{actionShortcut}</span> : null}
      </Button>
    </div>
  );
}
