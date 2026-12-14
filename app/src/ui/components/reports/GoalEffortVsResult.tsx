import type { GoalEffortResult, GoalIndicatorProgress, Id, ProjectMeta } from './types';
import { clamp01, fmtMinutes, fmtPct } from './format';
import { ChartCard, DataTable, EmptyState, Legend, cx } from './primitives';

export interface GoalEffortVsResultProps {
  goals: GoalEffortResult[];
  projects: ProjectMeta[];
  title?: string;
  subtitle?: string;
  onGoalClick?: (goalId: Id) => void;
}

/** Track = a lighter step of the fill's own hue (same-ramp meter). */
export function trackOf(color: string): string {
  return `color-mix(in oklab, ${color} 22%, var(--viz-surface))`;
}

export interface MeterProps {
  value: number;
  max: number;
  color: string;
  label: string;
  valueText: string;
  /** Optional marker (e.g. weekly commit) on the same scale. */
  marker?: number | null;
  markerLabel?: string;
  /** Scale max when different from `max` (e.g. to leave room past the commit marker). */
  scaleMax?: number;
  thin?: boolean;
}

/** Horizontal meter: fill from 0, 4px rounded data-end, optional target marker. */
export function Meter({
  value,
  max,
  color,
  label,
  valueText,
  marker,
  markerLabel,
  scaleMax,
  thin,
}: MeterProps) {
  const top = Math.max(scaleMax ?? max, 1);
  const pct = clamp01(value / top) * 100;
  const markerPct = marker != null ? clamp01(marker / top) * 100 : null;
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(value, max)}
      aria-valuetext={valueText}
      className={cx('relative w-full rounded-[4px]', thin ? 'h-1.5' : 'h-2.5')}
      style={{ background: trackOf(color) }}
    >
      {pct > 0 ? (
        <div
          className="absolute inset-y-0 left-0 rounded-l-[2px] rounded-r-[4px]"
          style={{ width: `${pct}%`, background: color, minWidth: 3 }}
        />
      ) : null}
      {markerPct !== null ? (
        <div
          aria-hidden
          title={markerLabel}
          className="absolute -top-[3px] -bottom-[3px] w-[2px] -translate-x-1/2 rounded-full"
          style={{ left: `${markerPct}%`, background: 'var(--viz-target)' }}
        />
      ) : null}
    </div>
  );
}

function IndicatorRow({ ind, color }: { ind: GoalIndicatorProgress; color: string }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5">
      <span className="truncate text-[11px] text-muted-foreground">{ind.name}</span>
      <span className="viz-tabular text-[11px] text-foreground">
        {ind.count}/{ind.weekly_target}
      </span>
      <div className="col-span-2">
        <Meter
          thin
          value={ind.count}
          max={ind.weekly_target}
          color={color}
          label={`${ind.name} this week`}
          valueText={`${ind.count} of ${ind.weekly_target}`}
        />
      </div>
    </div>
  );
}

function effortText(g: GoalEffortResult): string {
  if (!g.weekly_commit_minutes) return `${fmtMinutes(g.effort_minutes)} · no commit`;
  return `${fmtMinutes(g.effort_minutes)} of ${fmtMinutes(g.weekly_commit_minutes)}`;
}

function resultText(g: GoalEffortResult): string {
  const r = g.result;
  if (r.kind === 'numeric') {
    const unit = r.unit ? ` ${r.unit}` : '';
    return `${r.current_value} / ${r.target_value}${unit}`;
  }
  return r.done ? 'Done' : 'Not done yet';
}

export function GoalEffortVsResult({
  goals,
  projects,
  title = 'Goal effort vs result',
  subtitle = 'Effort = recorded minutes linked to the goal this week, against its weekly commit. Result = progress to the outcome.',
  onGoalClick,
}: GoalEffortVsResultProps) {
  const colorOf = (pid: Id | null) => projects.find((p) => p.id === pid)?.color ?? 'var(--viz-muted)';
  const nameOf = (pid: Id | null) => projects.find((p) => p.id === pid)?.name ?? 'No project';

  const table = (
    <DataTable
      caption={title}
      columns={[
        { key: 'goal', label: 'Goal' },
        { key: 'effort', label: 'Effort', numeric: true },
        { key: 'commit', label: 'Commit', numeric: true },
        { key: 'result', label: 'Result', numeric: true },
      ]}
      rows={goals.map((g) => ({
        _key: g.goal_id,
        goal: g.title,
        effort: fmtMinutes(g.effort_minutes),
        commit: g.weekly_commit_minutes ? fmtMinutes(g.weekly_commit_minutes) : '—',
        result:
          g.result.kind === 'binary' && g.result.indicators.length
            ? `${resultText(g)} (${g.result.indicators.map((i) => `${i.name} ${i.count}/${i.weekly_target}`).join(', ')})`
            : resultText(g),
      }))}
    />
  );

  return (
    <ChartCard
      title={title}
      subtitle={subtitle}
      table={table}
      legend={
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <Legend
            label={`${title} legend`}
            items={[{ key: 'commit', label: 'Weekly commit', color: 'var(--viz-target)', kind: 'marker' }]}
          />
          <span className="text-[11px] text-muted-foreground">
            Bars use the goal’s project colour; the pale track is what is left.
          </span>
        </div>
      }
    >
      {goals.length === 0 ? (
        <EmptyState>No active goals. Add one on the Goals screen.</EmptyState>
      ) : (
        <ul className="m-0 flex list-none flex-col divide-y divide-[var(--viz-border)] p-0">
          {goals.map((g) => {
            const color = colorOf(g.project_id);
            const commit = g.weekly_commit_minutes ?? 0;
            const scaleMax = Math.max(commit * 1.25, g.effort_minutes, 60);
            const effortRatio = commit ? g.effort_minutes / commit : null;
            const r = g.result;
            const TitleTag = onGoalClick ? 'button' : 'span';
            return (
              <li
                key={g.goal_id}
                className="grid grid-cols-1 gap-x-6 gap-y-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)]"
              >
                <div className="flex min-w-0 items-start gap-2">
                  <span
                    aria-hidden
                    className="mt-1 size-2 shrink-0 rounded-full"
                    style={{ background: color }}
                  />
                  <div className="min-w-0">
                    <TitleTag
                      {...(onGoalClick
                        ? { type: 'button' as const, onClick: () => onGoalClick(g.goal_id) }
                        : {})}
                      className={cx(
                        'line-clamp-2 block max-w-full text-left text-sm leading-5 text-foreground',
                        onGoalClick &&
                          'cursor-pointer rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring',
                      )}
                    >
                      {g.title}
                    </TitleTag>
                    <div className="text-[11px] text-muted-foreground">
                      {nameOf(g.project_id)}
                      {g.status !== 'active' ? ` · ${g.status}` : ''}
                    </div>
                  </div>
                </div>

                <div className="flex min-w-0 flex-col gap-1.5">
                  <div className="flex items-baseline justify-between gap-2 text-[11px]">
                    <span className="text-muted-foreground">Effort</span>
                    <span className="viz-tabular whitespace-nowrap text-foreground">
                      {effortText(g)}
                      {effortRatio !== null ? (
                        <span className="text-muted-foreground"> · {fmtPct(effortRatio)}</span>
                      ) : null}
                    </span>
                  </div>
                  <Meter
                    value={g.effort_minutes}
                    max={commit || scaleMax}
                    scaleMax={scaleMax}
                    color={color}
                    marker={g.weekly_commit_minutes}
                    markerLabel={
                      g.weekly_commit_minutes
                        ? `Weekly commit ${fmtMinutes(g.weekly_commit_minutes)}`
                        : undefined
                    }
                    label={`${g.title}: effort this week`}
                    valueText={effortText(g)}
                  />
                </div>

                <div className="flex min-w-0 flex-col gap-1.5">
                  <div className="flex items-baseline justify-between gap-2 text-[11px]">
                    <span className="text-muted-foreground">Result</span>
                    {r.kind === 'binary' ? (
                      <span
                        className={cx(
                          'inline-flex items-center gap-1',
                          r.done ? 'text-foreground' : 'text-muted-foreground',
                        )}
                      >
                        {r.done ? (
                          <svg aria-hidden width="11" height="11" viewBox="0 0 12 12">
                            <circle cx="6" cy="6" r="6" style={{ fill: 'var(--viz-good)' }} />
                            <path
                              d="M3.4 6.2l1.8 1.8 3.4-3.6"
                              fill="none"
                              strokeWidth="1.6"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              style={{ stroke: 'var(--viz-surface)' }}
                            />
                          </svg>
                        ) : (
                          <svg aria-hidden width="11" height="11" viewBox="0 0 12 12">
                            <circle
                              cx="6"
                              cy="6"
                              r="5"
                              fill="none"
                              strokeWidth="1.5"
                              style={{ stroke: 'var(--viz-muted)' }}
                            />
                          </svg>
                        )}
                        {resultText(g)}
                      </span>
                    ) : (
                      <span className="viz-tabular whitespace-nowrap text-foreground">
                        {resultText(g)}
                        <span className="text-muted-foreground">
                          {' '}
                          · {fmtPct(r.target_value ? r.current_value / r.target_value : null)}
                        </span>
                      </span>
                    )}
                  </div>
                  {r.kind === 'numeric' ? (
                    <Meter
                      value={r.current_value}
                      max={r.target_value}
                      color={color}
                      label={`${g.title}: result`}
                      valueText={resultText(g)}
                    />
                  ) : r.indicators.length ? (
                    <div className="flex flex-col gap-1.5">
                      {r.indicators.map((ind) => (
                        <IndicatorRow key={ind.indicator_id} ind={ind} color={color} />
                      ))}
                    </div>
                  ) : (
                    <span className="text-[11px] text-muted-foreground">No leading indicators</span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </ChartCard>
  );
}
