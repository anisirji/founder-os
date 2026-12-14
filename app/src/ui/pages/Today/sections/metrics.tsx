import { Link } from 'react-router-dom';
import type { SectionMeta } from '../../../lib/collect';
import { fmtMinutes } from '../../../components/reports';
import { Card, Eyebrow } from '../../../components/ui/card';
import { useTimeReport } from '../../../hooks/reports';

export const section: SectionMeta = { id: 'metrics', title: 'Today so far', order: 50 };

type Ratio = { pct: number } | null | undefined;

function Num({ id, name, ratio }: { id: string; name: string; ratio: Ratio }) {
  return (
    <span data-testid={id} data-value={ratio ? String(ratio.pct) : ''}>
      {name}{' '}
      <strong className="font-semibold text-foreground">{ratio ? `${Math.round(ratio.pct)}%` : '—'}</strong>
    </span>
  );
}

/**
 * SPEC §12.2 metrics line: "Today: plan match 83% · coverage 75% · career 62%" (+ untracked, never hidden, and
 * breaks in planned time / "break ran over by N min", DECISIONS §25). Shown in Home's right rail.
 */
export default function MetricsSection() {
  const { data } = useTimeReport('day');
  const m = data?.metrics;
  return (
    <Card className="px-5 py-3.5" data-testid="today-stats-card">
      <Eyebrow>Today so far</Eyebrow>
      <p
        className="m-0 mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-muted-foreground"
        data-testid="today-stat-line"
      >
        <Num id="today-plan-match" name="plan match" ratio={m?.plan_match} />
        <span aria-hidden>·</span>
        <Num id="today-coverage" name="coverage" ratio={m?.tracking_coverage} />
        <span aria-hidden>·</span>
        <Num id="today-career-share" name="career" ratio={m?.career_share} />
        {m && m.untracked_min > 0 ? (
          <>
            <span aria-hidden>·</span>
            <span data-testid="today-untracked" data-value={String(m.untracked_min)}>
              untracked{' '}
              <strong className="font-semibold text-foreground">{fmtMinutes(m.untracked_min)}</strong>
            </span>
          </>
        ) : null}
        {m && m.breaks_in_plan_min > 0 ? (
          <>
            <span aria-hidden>·</span>
            <span
              data-testid="today-breaks"
              data-value={String(m.breaks_in_plan_min)}
              title="Recorded breaks inside planned work (not counted as untracked)"
            >
              breaks{' '}
              <strong className="font-semibold text-foreground">{fmtMinutes(m.breaks_in_plan_min)}</strong>
            </span>
          </>
        ) : null}
        {m?.break_ran_over_min ? (
          <span className="basis-full text-xs text-warning" data-testid="today-break-overrun">
            Break ran over by {fmtMinutes(m.break_ran_over_min)}
          </span>
        ) : null}
        {data ? (
          <Link
            to={`/timeline/review?period=day&start=${data.start}`}
            className="ml-auto text-xs underline-offset-2 hover:text-foreground hover:underline"
          >
            Review today
          </Link>
        ) : null}
      </p>
    </Card>
  );
}
