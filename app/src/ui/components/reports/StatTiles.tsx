import type { ReactNode } from 'react';
import type { HeadlineStats, Ratio } from './types';
import { fmtMinutes, fmtPct } from './format';
import { cx } from './primitives';

/* ------------------------------------------------------------------ Today line */

export interface TodayStatLineProps {
  stats: HeadlineStats;
  /** Prefix, default "Today". */
  label?: string;
  className?: string;
}

/**
 * "Today: plan match 83% · coverage 75% · career 62%".
 * Wording rule (SPEC §9): "plan match", never "productive".
 */
export function TodayStatLine({ stats, label = 'Today', className }: TodayStatLineProps) {
  const parts: Array<{ k: string; name: string; value: string }> = [
    { k: 'plan_match', name: 'plan match', value: fmtPct(stats.plan_match) },
    { k: 'coverage', name: 'coverage', value: fmtPct(stats.coverage) },
    { k: 'career', name: 'career', value: fmtPct(stats.career_share) },
  ];
  return (
    <p className={cx('m-0 text-sm text-muted-foreground', className)} data-testid="today-stat-line">
      <span className="text-muted-foreground">{label}:</span>{' '}
      {parts.map((p, i) => (
        <span key={p.k}>
          {i > 0 ? (
            <span aria-hidden className="text-muted-foreground">
              {' '}
              ·{' '}
            </span>
          ) : null}
          {i > 0 ? <span className="sr-only">, </span> : null}
          {p.name} <strong className="font-semibold text-foreground">{p.value}</strong>
        </span>
      ))}
    </p>
  );
}

/* ------------------------------------------------------------------ stat tile */

export interface StatTileProps {
  label: string;
  value: string;
  /** Secondary line, e.g. "target 60%" or "of 6h 40m planned". */
  hint?: ReactNode;
  /** Optional sparkline / small figure. */
  trend?: ReactNode;
  className?: string;
}

export function StatTile({ label, value, hint, trend, className }: StatTileProps) {
  return (
    <div
      className={cx(
        'flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-surface px-4 py-3',
        className,
      )}
    >
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="flex items-end justify-between gap-3">
        <div className="text-2xl leading-none font-semibold text-foreground">{value}</div>
        {trend ? <div className="shrink-0">{trend}</div> : null}
      </div>
      {hint ? <div className="text-[11px] text-muted-foreground">{hint}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ headline tiles */

export interface HeadlineStatTilesProps {
  stats: HeadlineStats;
  /** Career target share for the hint, default 0.6. */
  careerTarget?: number;
  className?: string;
}

function targetHint(share: Ratio, target: number): string {
  const t = Math.round(target * 100);
  if (share === null) return `target ${t}%`;
  const d = Math.round(share * 100) - t;
  return d === 0 ? `on the ${t}% target` : `${Math.abs(d)} pts ${d > 0 ? 'above' : 'below'} ${t}% target`;
}

/** Plan match · coverage · career share (+ untracked if given) as a KPI row. */
export function HeadlineStatTiles({ stats, careerTarget = 0.6, className }: HeadlineStatTilesProps) {
  return (
    <div className={cx('grid grid-cols-2 gap-3 md:grid-cols-4', className)}>
      <StatTile
        label="Plan match"
        value={fmtPct(stats.plan_match)}
        hint="recorded time on the planned work"
      />
      <StatTile label="Coverage" value={fmtPct(stats.coverage)} hint="planned minutes with a record" />
      <StatTile
        label="Career share"
        value={fmtPct(stats.career_share)}
        hint={targetHint(stats.career_share, careerTarget)}
      />
      {stats.untracked_minutes !== undefined ? (
        <StatTile
          label="Untracked"
          value={fmtMinutes(stats.untracked_minutes)}
          hint="planned, nothing recorded"
        />
      ) : null}
    </div>
  );
}
