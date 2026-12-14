import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts';
import type { GoalEffortWeek, LocalDate } from './types';
import { fmtDayMonth, fmtHoursTick, fmtMinutes, fmtPct, fmtWeekRange } from './format';
import { ChartCard, DataTable, EmptyState, Legend, TooltipShell } from './primitives';
import { Segment } from './shapes';
import { hourTicks } from './scale';

export interface GoalEffortChartProps {
  /** Oldest → newest; the last week is the current one and is emphasised. */
  weeks: GoalEffortWeek[];
  weekly_commit_minutes: number | null;
  /** The goal's project colour. */
  color: string;
  title?: string;
  subtitle?: string;
  height?: number;
  onWeekClick?: (weekStart: LocalDate) => void;
}

/** Goal detail: recorded effort per week against the weekly commit. */
export function GoalEffortChart({
  weeks,
  weekly_commit_minutes,
  color,
  title = 'Effort per week',
  subtitle = 'Recorded minutes linked to this goal (via task or project).',
  height = 220,
  onWeekClick,
}: GoalEffortChartProps) {
  const commit = weekly_commit_minutes ?? 0;
  const maxMin = Math.max(60, commit * 1.15, ...weeks.map((w) => w.effort_minutes));
  const ticks = hourTicks(maxMin);
  const current = weeks[weeks.length - 1];
  const rows = weeks.map((w, i) => ({ ...w, current: i === weeks.length - 1 }));
  const weeksMet = commit ? weeks.filter((w) => w.effort_minutes >= commit).length : null;

  const renderTooltip = (props: TooltipContentProps) => {
    if (!props.active || !props.payload?.length) return null;
    const ws = String(props.label ?? '');
    const w = weeks.find((x) => x.week_start === ws);
    if (!w) return null;
    return (
      <TooltipShell
        title={`Week ${fmtWeekRange(ws)}`}
        rows={[{ key: 'e', label: 'effort', value: fmtMinutes(w.effort_minutes), color }]}
        footer={
          commit ? `${fmtPct(w.effort_minutes / commit)} of ${fmtMinutes(commit)} commit` : 'No weekly commit'
        }
      />
    );
  };

  const table = (
    <DataTable
      caption={title}
      columns={[
        { key: 'week', label: 'Week' },
        { key: 'effort', label: 'Effort', numeric: true },
        { key: 'vs', label: 'Of commit', numeric: true },
      ]}
      rows={weeks.map((w) => ({
        _key: w.week_start,
        week: fmtWeekRange(w.week_start),
        effort: fmtMinutes(w.effort_minutes),
        vs: commit ? fmtPct(w.effort_minutes / commit) : '—',
      }))}
    />
  );

  return (
    <ChartCard
      title={title}
      subtitle={subtitle}
      headline={
        current ? (
          <span className="viz-tabular">
            This week{' '}
            <strong className="font-semibold text-foreground">{fmtMinutes(current.effort_minutes)}</strong>
            {commit ? (
              <>
                {' '}
                of {fmtMinutes(commit)} commit
                <span className="text-muted-foreground">
                  {' '}
                  · commit met {weeksMet} of {weeks.length} weeks
                </span>
              </>
            ) : (
              <span className="text-muted-foreground"> · no weekly commit</span>
            )}
          </span>
        ) : undefined
      }
      table={table}
      legend={
        commit ? (
          <Legend
            label={`${title} legend`}
            items={[
              { key: 'e', label: 'Effort', color },
              {
                key: 'c',
                label: `Weekly commit ${fmtMinutes(commit)}`,
                color: 'var(--viz-target)',
                kind: 'marker',
              },
            ]}
          />
        ) : null
      }
    >
      {weeks.length === 0 ? (
        <EmptyState>No effort recorded for this goal yet.</EmptyState>
      ) : (
        <div style={{ height }}>
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 500, height }}>
            <BarChart
              data={rows}
              margin={{ top: 14, right: 8, bottom: 0, left: -8 }}
              barSize={20}
              onClick={(s) => {
                if (onWeekClick && s && s.activeLabel != null) onWeekClick(String(s.activeLabel));
              }}
            >
              <CartesianGrid vertical={false} stroke="var(--viz-grid)" />
              <XAxis
                dataKey="week_start"
                tickFormatter={(v: string) => fmtDayMonth(v)}
                tickLine={false}
                axisLine={{ stroke: 'var(--viz-axis)' }}
                tick={{ fontSize: 11, fill: 'var(--viz-muted)' }}
                interval="preserveStartEnd"
                height={26}
              />
              <YAxis
                ticks={ticks}
                domain={[0, ticks[ticks.length - 1] ?? maxMin]}
                tickFormatter={fmtHoursTick}
                tickLine={false}
                axisLine={false}
                width={44}
                tick={{ fontSize: 11, fill: 'var(--viz-muted)' }}
              />
              <Tooltip
                content={renderTooltip}
                cursor={{ fill: 'var(--viz-border)' }}
                isAnimationActive={false}
                wrapperStyle={{ outline: 'none', zIndex: 10 }}
              />
              <Bar
                dataKey="effort_minutes"
                name="Effort"
                isAnimationActive={false}
                shape={(sp: {
                  x?: number;
                  y?: number;
                  width?: number;
                  height?: number;
                  payload?: { current?: boolean };
                }) => (
                  <Segment
                    {...sp}
                    fill={color}
                    opacity={sp.payload?.current ? 1 : 0.55}
                    isEnd
                    orientation="vertical"
                  />
                )}
              />
              {commit ? (
                <ReferenceLine
                  y={commit}
                  stroke="var(--viz-target)"
                  strokeWidth={1.5}
                  label={(lp: { viewBox?: { x?: number; y?: number; width?: number } }) => (
                    <text
                      x={(lp.viewBox?.x ?? 0) + (lp.viewBox?.width ?? 0)}
                      y={(lp.viewBox?.y ?? 0) - 6}
                      textAnchor="end"
                      fontSize={10}
                      style={{
                        fill: 'var(--viz-ink-2)',
                        paintOrder: 'stroke',
                        stroke: 'var(--viz-surface)',
                        strokeWidth: 3,
                      }}
                    >
                      commit {fmtMinutes(commit)}
                    </text>
                  )}
                />
              ) : null}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ sparkline */

export interface GoalEffortSparklineProps {
  weeks: GoalEffortWeek[];
  weekly_commit_minutes: number | null;
  color: string;
  /** Accessible name, e.g. the goal title. */
  label: string;
  width?: number;
  height?: number;
}

/** Compact effort trend for goal cards: 2px line, end dot, commit hairline. Hover-free (it is a figure). */
export function GoalEffortSparkline({
  weeks,
  weekly_commit_minutes,
  color,
  label,
  width = 120,
  height = 32,
}: GoalEffortSparklineProps) {
  const pad = 5;
  const commit = weekly_commit_minutes ?? 0;
  const max = Math.max(1, commit, ...weeks.map((w) => w.effort_minutes));
  const n = weeks.length;
  const x = (i: number) => (n <= 1 ? width / 2 : pad + (i * (width - pad * 2)) / (n - 1));
  const y = (v: number) => height - pad - (v / max) * (height - pad * 2);
  const pts = weeks.map((w, i) => `${x(i).toFixed(1)},${y(w.effort_minutes).toFixed(1)}`).join(' ');
  const last = weeks[n - 1];
  const summary = last
    ? `${label}: ${fmtMinutes(last.effort_minutes)} this week${commit ? ` of ${fmtMinutes(commit)} commit` : ''}; ${n} weeks shown.`
    : `${label}: no effort recorded.`;
  return (
    <svg
      role="img"
      aria-label={summary}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="block overflow-visible"
    >
      <title>{summary}</title>
      {commit ? (
        <line
          x1={0}
          x2={width}
          y1={y(commit)}
          y2={y(commit)}
          strokeWidth={1}
          style={{ stroke: 'var(--viz-axis)' }}
        />
      ) : null}
      {n > 1 ? (
        <polyline
          points={pts}
          fill="none"
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
          style={{ stroke: color }}
        />
      ) : null}
      {last ? (
        <circle
          cx={x(n - 1)}
          cy={y(last.effort_minutes)}
          r={4}
          strokeWidth={2}
          style={{ fill: color, stroke: 'var(--viz-surface)' }}
        />
      ) : null}
    </svg>
  );
}
