import { useMemo } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts';
import type { DayCoverage, LocalDate, Ratio } from './types';
import { fmtDayLong, fmtMinutes, fmtPct, fmtWeekday } from './format';
import { ChartCard, DataTable, EmptyState, Legend, TooltipShell } from './primitives';
import { Segment } from './shapes';

export interface CoverageChartProps {
  days: DayCoverage[];
  /**
   * Period totals from the metrics service (minute-weighted, NOT an average of the daily %).
   * Shown in the headline when given.
   */
  summary?: { coverage: Ratio; plan_match: Ratio };
  title?: string;
  subtitle?: string;
  height?: number;
  onDayClick?: (date: LocalDate) => void;
}

type Row = { date: string; coverage: number | null; plan_match: number | null; noPlan: boolean };

export function CoverageChart({
  days,
  summary,
  title = 'Tracking coverage',
  subtitle = 'Coverage = recorded ÷ planned work minutes. Plan match = recorded minutes on the planned project/task.',
  height = 240,
  onDayClick,
}: CoverageChartProps) {
  const rows: Row[] = useMemo(
    () =>
      days.map((d) => ({
        date: d.date,
        coverage: d.coverage === null ? null : Math.round(d.coverage * 100),
        plan_match: d.plan_match === null ? null : Math.round(d.plan_match * 100),
        noPlan: d.planned_minutes === 0,
      })),
    [days],
  );

  const renderTooltip = (props: TooltipContentProps) => {
    if (!props.active || !props.payload?.length) return null;
    const date = String(props.label ?? '');
    const d = days.find((x) => x.date === date);
    if (!d) return null;
    return (
      <TooltipShell
        title={fmtDayLong(date)}
        rows={[
          { key: 'c', label: 'coverage', value: fmtPct(d.coverage), color: 'var(--viz-metric-1)' },
          { key: 'm', label: 'plan match', value: fmtPct(d.plan_match), color: 'var(--viz-metric-2)' },
        ]}
        footer={d.planned_minutes ? `${fmtMinutes(d.planned_minutes)} planned` : 'Nothing planned'}
      />
    );
  };

  const table = (
    <DataTable
      caption={`${title}, per day`}
      columns={[
        { key: 'day', label: 'Day' },
        { key: 'planned', label: 'Planned', numeric: true },
        { key: 'coverage', label: 'Coverage', numeric: true },
        { key: 'match', label: 'Plan match', numeric: true },
      ]}
      rows={days.map((d) => ({
        _key: d.date,
        day: onDayClick ? (
          <button
            type="button"
            className="hover:underline focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => onDayClick(d.date)}
          >
            {fmtDayLong(d.date)}
          </button>
        ) : (
          fmtDayLong(d.date)
        ),
        planned: fmtMinutes(d.planned_minutes),
        coverage: fmtPct(d.coverage),
        match: fmtPct(d.plan_match),
      }))}
    />
  );

  const headline = summary ? (
    <span className="viz-tabular">
      Coverage <strong className="font-semibold text-foreground">{fmtPct(summary.coverage)}</strong> · plan
      match <strong className="font-semibold text-foreground">{fmtPct(summary.plan_match)}</strong>
    </span>
  ) : undefined;

  return (
    <ChartCard
      title={title}
      subtitle={subtitle}
      headline={headline}
      table={table}
      legend={
        <Legend
          label={`${title} legend`}
          items={[
            { key: 'coverage', label: 'Coverage', color: 'var(--viz-metric-1)' },
            { key: 'match', label: 'Plan match', color: 'var(--viz-metric-2)', kind: 'line' },
          ]}
        />
      }
    >
      {days.length === 0 ? (
        <EmptyState>Nothing planned in this range.</EmptyState>
      ) : (
        <div style={{ height }}>
          <p className="sr-only">
            {summary
              ? `Coverage ${fmtPct(summary.coverage)}, plan match ${fmtPct(summary.plan_match)} for the period.`
              : ''}
          </p>
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 500, height }}>
            <ComposedChart
              data={rows}
              margin={{ top: 10, right: 8, bottom: 0, left: -8 }}
              barSize={20}
              onClick={(s) => {
                if (onDayClick && s && s.activeLabel != null) onDayClick(String(s.activeLabel));
              }}
              style={{ cursor: onDayClick ? 'pointer' : undefined }}
            >
              <CartesianGrid vertical={false} stroke="var(--viz-grid)" />
              <XAxis
                dataKey="date"
                interval={0}
                tickLine={false}
                axisLine={{ stroke: 'var(--viz-axis)' }}
                height={36}
                tick={(p: { x: number | string; y: number | string; payload: { value: string } }) => {
                  const row = rows.find((r) => r.date === p.payload.value);
                  return (
                    <g>
                      <text
                        x={Number(p.x)}
                        y={Number(p.y) + 12}
                        textAnchor="middle"
                        fontSize={11}
                        style={{ fill: 'var(--viz-ink-2)' }}
                      >
                        {fmtWeekday(p.payload.value)}
                      </text>
                      {row?.noPlan ? (
                        <text
                          x={Number(p.x)}
                          y={Number(p.y) + 26}
                          textAnchor="middle"
                          fontSize={9}
                          style={{ fill: 'var(--viz-muted)' }}
                        >
                          no plan
                        </text>
                      ) : null}
                    </g>
                  );
                }}
              />
              <YAxis
                domain={[0, 100]}
                ticks={[0, 25, 50, 75, 100]}
                tickFormatter={(v: number) => `${v}%`}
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
                dataKey="coverage"
                name="Coverage"
                isAnimationActive={false}
                shape={(sp: { x?: number; y?: number; width?: number; height?: number }) => (
                  <Segment {...sp} fill="var(--viz-metric-1)" isEnd orientation="vertical" />
                )}
              />
              <Line
                dataKey="plan_match"
                name="Plan match"
                type="linear"
                connectNulls={false}
                isAnimationActive={false}
                stroke="var(--viz-metric-2)"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                dot={{ r: 4, strokeWidth: 2, stroke: 'var(--viz-surface)', fill: 'var(--viz-metric-2)' }}
                activeDot={{
                  r: 5,
                  strokeWidth: 2,
                  stroke: 'var(--viz-surface)',
                  fill: 'var(--viz-metric-2)',
                }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </ChartCard>
  );
}
