import { CheckCircle2 } from 'lucide-react';
import { usePendingCheckin } from '../../hooks/checkins';
import { useTimeFormat } from '../../hooks/sessions';
import { CheckinForm } from '../../mini/QuickCheckin/CheckinForm';

/** Check-in card: answer the pending check-in inline (the same form as the Quick Check-in window). */
export function CheckinCard({ checkinId }: { checkinId: string | null }) {
  const q = usePendingCheckin();
  const time = useTimeFormat();
  const c = q.data?.checkin ?? null;
  if (!c || (checkinId && c.id !== checkinId))
    return (
      <div
        data-testid="chat-checkin-card"
        data-state="done"
        className="flex items-center gap-2 self-start rounded-full border border-border bg-surface-2/70 px-2.5 py-1 text-xs text-muted-foreground"
      >
        <CheckCircle2 className="size-3.5 text-success" />{' '}
        {checkinId ? 'Check-in answered' : 'No check-in is waiting'}
      </div>
    );
  return (
    <div
      data-testid="chat-checkin-card"
      data-state="pending"
      className="rounded-xl border border-border bg-surface p-3.5 shadow-card"
    >
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-faint-foreground">
        Check-in {time(c.dueAt)}
      </p>
      <CheckinForm checkin={c} compact />
    </div>
  );
}
