import { CheckCheck, FileText, RotateCw } from 'lucide-react';
import { Button } from '../ui/button';
import { Eyebrow } from '../ui/card';
import { AudioPlayer } from './AudioPlayer';
import { ExtractionCard } from './ExtractionCard';
import { StatusChip } from './StatusChip';
import { cn } from '../../lib/utils';
import type { ExtractionEdit, ExtractionVM, InboxItemVM, InboxOriginal, ProjectRef } from '../../types';

export interface InboxItemDetailProps {
  item: InboxItemVM;
  original: InboxOriginal;
  extractions: ExtractionVM[];
  projects: ProjectRef[];
  onAccept: (id: string) => void;
  onReject: (id: string) => void;
  onEdit: (id: string, edit: ExtractionEdit) => void;
  onAcceptAll: () => void;
  onReprocess?: () => void;
  onOpenEntity?: (id: string) => void;
  className?: string;
}

function Original({ original }: { original: InboxOriginal }) {
  switch (original.kind) {
    case 'audio':
      return (
        <div className="flex flex-col gap-3">
          <AudioPlayer
            url={original.url}
            peaks={original.peaks}
            durationSec={original.durationSec}
            label="Voice note"
          />
          {original.transcript ? (
            <blockquote className="max-h-64 overflow-auto rounded-lg bg-surface-2/60 p-3 text-sm leading-relaxed text-muted-foreground">
              {original.transcript}
            </blockquote>
          ) : null}
        </div>
      );
    case 'image':
      return (
        <figure className="flex flex-col gap-2">
          <img
            src={original.url}
            alt={original.alt}
            className="max-h-80 w-full rounded-lg border border-border object-contain bg-surface-2"
          />
          {original.ocrText ? (
            <figcaption className="text-xs text-muted-foreground">{original.ocrText}</figcaption>
          ) : null}
        </figure>
      );
    case 'file':
      return (
        <div className="flex items-center gap-3 rounded-lg border border-border bg-surface-2/60 p-3 text-sm">
          <FileText className="size-5 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{original.name}</span>
          <span className="text-xs text-faint-foreground">{original.sizeLabel}</span>
        </div>
      );
    default:
      return (
        <p className="whitespace-pre-wrap rounded-lg bg-surface-2/60 p-3 text-sm leading-relaxed">
          {original.text}
        </p>
      );
  }
}

/** Expanded inbox item: the original on the left, extraction cards on the right. */
export function InboxItemDetail({
  item,
  original,
  extractions,
  projects,
  onAccept,
  onReject,
  onEdit,
  onAcceptAll,
  onReprocess,
  onOpenEntity,
  className,
}: InboxItemDetailProps) {
  const pending = extractions.filter((e) => e.status === 'proposed').length;
  return (
    <section
      data-testid="inbox-item-detail"
      data-id={item.id}
      aria-label="Inbox item"
      className={cn(
        'grid gap-5 rounded-xl border border-border bg-surface p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]',
        className,
      )}
    >
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <Eyebrow>Original</Eyebrow>
          <StatusChip status={item.status} />
        </div>
        <Original original={original} />
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <Eyebrow>Found {extractions.length}</Eyebrow>
          <div className="flex gap-1.5">
            {onReprocess && (
              <Button size="xs" variant="ghost" data-testid="inbox-item-reprocess" onClick={onReprocess}>
                <RotateCw /> Reprocess
              </Button>
            )}
            <Button
              size="xs"
              variant="secondary"
              data-testid="extraction-accept-all"
              onClick={onAcceptAll}
              disabled={pending === 0}
            >
              <CheckCheck /> Accept all{pending ? ` (${pending})` : ''}
            </Button>
          </div>
        </div>
        {extractions.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border-strong/60 p-4 text-sm text-muted-foreground">
            Nothing actionable was found in this item.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {extractions.map((x) => (
              <ExtractionCard
                key={x.id}
                extraction={x}
                projects={projects}
                onAccept={onAccept}
                onReject={onReject}
                onEdit={onEdit}
                onOpenEntity={onOpenEntity}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
