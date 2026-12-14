import { FileText, Image as ImageIcon, Mic, RotateCw, Sparkles, Type } from 'lucide-react';
import { Button } from '../ui/button';
import { StatusChip } from './StatusChip';
import { cn } from '../../lib/utils';
import { formatClock } from '../../lib/format';
import type { InboxItemVM, InboxKind } from '../../types';

const KIND_ICON: Record<InboxKind, typeof Type> = {
  text: Type,
  audio: Mic,
  image: ImageIcon,
  file: FileText,
};

export interface InboxListProps {
  items: InboxItemVM[];
  selectedId?: string | null;
  onSelect: (id: string) => void;
  onProcess: (id: string) => void;
  onRetry: (id: string) => void;
  onOpenSettings?: () => void;
  className?: string;
}

export function InboxRow({
  item,
  selected,
  onSelect,
  onProcess,
  onRetry,
  onOpenSettings,
}: { item: InboxItemVM; selected: boolean } & Omit<InboxListProps, 'items' | 'selectedId' | 'className'>) {
  const Icon = KIND_ICON[item.kind];
  return (
    <li
      data-testid="inbox-item"
      data-id={item.id}
      data-kind={item.kind}
      data-state={item.status}
      className={cn(
        'group relative flex items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors',
        selected ? 'border-border-strong bg-surface-2' : 'border-transparent hover:bg-surface-2/60',
        item.status === 'done' && 'opacity-60',
      )}
    >
      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-surface-3 text-muted-foreground">
        <Icon className="size-3.5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <button
          type="button"
          data-testid="inbox-item-open"
          onClick={() => onSelect(item.id)}
          aria-expanded={selected}
          className="block w-full rounded-sm text-left text-sm text-foreground outline-none after:absolute after:inset-0 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="line-clamp-1">{item.preview}</span>
        </button>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-faint-foreground">
          <StatusChip status={item.status} />
          <span>{item.createdLabel}</span>
          {item.durationSec ? <span className="tabular">{formatClock(item.durationSec)}</span> : null}
          {item.extractionCount ? <span>{item.extractionCount} found</span> : null}
        </div>
        {item.error && (item.status === 'failed' || item.status === 'needs_key') ? (
          <p
            data-testid={item.status === 'needs_key' ? 'inbox-item-needs-key' : 'inbox-item-error'}
            className={cn('mt-1.5 text-xs', item.status === 'failed' ? 'text-danger' : 'text-warning')}
          >
            {item.error}
            {item.status === 'needs_key' && onOpenSettings ? (
              <button
                type="button"
                data-testid="inbox-item-open-settings"
                onClick={onOpenSettings}
                className="relative z-10 ml-1 underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Open Settings
              </button>
            ) : null}
          </p>
        ) : null}
      </div>
      <div className="relative z-10 shrink-0">
        {item.status === 'new' && (
          <Button
            size="xs"
            variant="secondary"
            data-testid="inbox-item-process"
            onClick={() => onProcess(item.id)}
          >
            <Sparkles /> Process
          </Button>
        )}
        {(item.status === 'failed' || item.status === 'needs_key') && (
          <Button
            size="xs"
            variant="secondary"
            data-testid="inbox-item-retry"
            onClick={() => onRetry(item.id)}
          >
            <RotateCw /> Retry
          </Button>
        )}
      </div>
    </li>
  );
}

export function InboxList({ items, selectedId, className, ...rest }: InboxListProps) {
  return (
    <ul className={cn('flex flex-col gap-0.5', className)} aria-label="Inbox items">
      {items.map((it) => (
        <InboxRow key={it.id} item={it} selected={it.id === selectedId} {...rest} />
      ))}
    </ul>
  );
}
