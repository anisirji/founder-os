import type { SectionMeta } from '../../../lib/collect';
import { Badge, Card } from '../../../components';
import { Eyebrow } from '../../../components/ui/card';
import { usePendingCheckin } from '../../../hooks/checkins';
import { useTimeFormat } from '../../../hooks/sessions';
import { CheckinForm } from '../../../mini/QuickCheckin/CheckinForm';

export const section: SectionMeta = { id: 'checkin', title: 'Check-in', order: 30 };

/** CHECK-IN card: the same row as the Quick Check-in window; answering in either clears both. */
export default function CheckinSection() {
  const q = usePendingCheckin();
  const time = useTimeFormat();
  const c = q.data?.checkin;
  if (!c) return null;
  return (
    <Card className="p-5" data-testid="today-checkin" data-state={c.status} data-checkin-id={c.id}>
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <Eyebrow>{c.catchUp ? 'Catch-up check-in' : `Check-in ${time(c.dueAt)}`}</Eyebrow>
        {c.catchUp ? <Badge tone="warning">After sleep or restart</Badge> : null}
      </div>
      <CheckinForm checkin={c} />
    </Card>
  );
}
