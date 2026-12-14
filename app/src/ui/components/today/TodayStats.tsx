import { Tooltip } from '../ui/tooltip';
import { formatMinutes, formatPercent } from '../../lib/format';
import { cn } from '../../lib/utils';
import type { DayStatsVM } from '../../types';

/** Metric wording follows SPEC §9: "plan match", never "productive". */
export const METRIC_HELP = {
  planMatch:
    'Plan match: recorded minutes that match the planned block ÷ recorded minutes inside planned blocks.',
  coverage: 'Coverage: recorded minutes inside planned work blocks ÷ planned work minutes.',
  career: 'Career share: career work minutes ÷ all recorded work minutes (target 60%, judged weekly).',
  untracked: 'Untracked: planned work minutes with nothing recorded.',
} as const;

function Stat({ label, value, help }: { label: string; value: string; help: string }) {
  return (
    <Tooltip content={<span className="block max-w-64">{help}</span>}>
      <span tabIndex={0} className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {label} <span className="tabular font-medium text-foreground">{value}</span>
      </span>
    </Tooltip>
  );
}

export function TodayStats({
  stats,
  label = 'Today',
  className,
}: {
  stats: DayStatsVM;
  label?: string;
  className?: string;
}) {
  return (
    <p
      className={cn('flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground', className)}
      aria-label={`${label} statistics`}
    >
      <span className="text-faint-foreground">{label}:</span>
      <Stat label="plan match" value={formatPercent(stats.planMatch)} help={METRIC_HELP.planMatch} />
      <span aria-hidden className="text-faint-foreground">
        ·
      </span>
      <Stat label="coverage" value={formatPercent(stats.coverage)} help={METRIC_HELP.coverage} />
      <span aria-hidden className="text-faint-foreground">
        ·
      </span>
      <Stat label="career" value={formatPercent(stats.careerShare)} help={METRIC_HELP.career} />
      {stats.untrackedMin != null && stats.untrackedMin > 0 ? (
        <>
          <span aria-hidden className="text-faint-foreground">
            ·
          </span>
          <Stat label="untracked" value={formatMinutes(stats.untrackedMin)} help={METRIC_HELP.untracked} />
        </>
      ) : null}
    </p>
  );
}
