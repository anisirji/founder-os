import { ReviewButton } from './ReviewButton';
import { SyncChip } from './SyncChip';

/** Reports/calendar items for the Timeline header: the Google sync chip and the Review button. */
export function TimelineHeaderExtras({
  period = 'week',
  start,
}: {
  period?: 'day' | 'week';
  start?: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <SyncChip />
      <ReviewButton period={period} start={start} />
    </div>
  );
}
