import { X } from 'lucide-react';
import type { EvidenceRef } from '../../../components/reports';
import { useCommandQuery } from '../../../lib/query';

const SHOW = [
  'title',
  'label',
  'rawText',
  'doingText',
  'nextIntent',
  'startAt',
  'endAt',
  'periodStart',
  'periodEnd',
  'status',
  'source',
  'kind',
  'estimateMin',
  'valueDelta',
  'note',
  'aiText',
];

/** Opens the record behind an evidence chip (S4-14: every claim links to a real record). */
export function EvidenceDrawer({ evidence, onClose }: { evidence: EvidenceRef; onClose: () => void }) {
  const q = useCommandQuery('get_record', { type: evidence.type, id: evidence.id }, { entities: [] });
  return (
    <aside
      data-testid="segment-detail"
      className="fixed right-4 bottom-4 z-40 w-80 rounded-xl border bg-popover p-4 text-sm text-popover-foreground shadow-lg"
    >
      <header className="mb-2 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">
            {evidence.type.replace('_', ' ')}
          </p>
          <p className="truncate font-medium">{q.data?.title ?? evidence.label ?? evidence.id}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="text-muted-foreground hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </header>
      {q.isError ? (
        <p className="text-muted-foreground">This record no longer exists.</p>
      ) : q.data ? (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
          {SHOW.filter((k) => q.data.fields[k] != null && q.data.fields[k] !== '').map((k) => (
            <div key={k} className="contents">
              <dt className="text-xs text-muted-foreground">{k.replace(/([A-Z])/g, ' $1').toLowerCase()}</dt>
              <dd
                className="m-0 break-words"
                data-testid={k === 'rawText' ? 'segment-detail-checkin-text' : undefined}
              >
                {String(q.data.fields[k])}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-muted-foreground">Loading…</p>
      )}
    </aside>
  );
}
