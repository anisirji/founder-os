import { Link } from 'react-router-dom';
import { Briefcase, ChevronRight } from 'lucide-react';
import type { SectionMeta } from '../../../lib/collect';
import { Card } from '../../../components/ui/card';
import { cn } from '../../../lib/utils';
import { useJobBriefing } from '../../../hooks/jobs';
import { railLine } from '../../Jobs/model';

export const section: SectionMeta = { id: 'jobs', title: 'Jobs', order: 45 };

/** Home rail: "Jobs: N need you · M replies due" → Jobs Today (DECISIONS §28). */
export default function JobsRailSection() {
  const { data } = useJobBriefing();
  const line = railLine(data);
  if (!line || !data) return null;
  const attention = data.needsYou.length + data.repliesDue.length > 0;
  return (
    <Card className="p-0">
      <Link
        to="/jobs"
        data-testid="rail-jobs"
        data-needs-you={data.needsYou.length}
        data-replies={data.repliesDue.length}
        className="group flex items-center gap-2.5 rounded-xl px-5 py-3 text-sm outline-none hover:bg-surface-2/60 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Briefcase className={cn('size-4 shrink-0', attention ? 'text-warning' : 'text-muted-foreground')} />
        <span
          className={cn('min-w-0 flex-1 truncate', attention ? 'text-foreground' : 'text-muted-foreground')}
        >
          {line}
        </span>
        <ChevronRight className="size-4 shrink-0 text-faint-foreground transition-transform group-hover:translate-x-0.5" />
      </Link>
    </Card>
  );
}
