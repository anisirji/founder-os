import { useMemo } from 'react';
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
import type { LocalDate, WeekAllocation } from './types';
import { fmtMinutes, fmtPct, fmtWeekRange } from './format';
import { ChartCard, DataTable, EmptyState, Legend, TooltipShell } from './primitives';
import { Segment } from './shapes';

export interface Allocation6040Props {
  /** Oldest → newest. The LAST entry is the week under review and is emphasised. */
  weeks: WeekAllocation[];
  /** Career target share, 0..1. Default 0.6 (60/40 career/business). */
  target?: number;
  /** Colour of the career share. Default: the Career project colour. */
  careerColor?: string;
  title?: string;
  subtitle?: string;
  onWeekClick?: (weekStart: LocalDate) => void;
}

type Row = {
  week_start: string;
  career: number;
  business: number;
  empty: boolean;
  current: boolean;
  label: string;
};

const ROW_H = 34;

export function Allocation6040({
  weeks,
  target = 0.6,
  careerColor = 'var(--project-career)',
  title = 'Career vs business',
  subtitle,
  onWeekClick,
}: Allocation6040Props) {
  const targetPct = Math.round(target * 100);
  const rows: Row[] = useMemo(
    () =>
      weeks.map((w, i) => {
        const s = w.career_share;
        return {
          week_start: w.week_start,
          career: s === null ? 0 : Math.round(s * 1000) / 10,
          business: s === null ? 0 : Math.round((1 - s) * 1000) / 10,
          empty: s === null,
          current: i === weeks.length - 1,
          label: fmtPct(s),
        };
      }),
    [weeks],
  );
  const current = weeks[weeks.length - 1];
  const deltaPts =
    current && current.career_share !== null ? Math.round(current.career_share * 100) - targetPct : null;

  const headline = current ? (
    <span className="viz-tabular">
      This week: career{' '}
      <strong className="font-semibold text-foreground">{fmtPct(current.career_share)}</strong> · business{' '}
      <strong className="font-semibold text-foreground">
        {current.career_share === null ? '—' : fmtPct(1 - current.career_share)}
      </strong>
      <span className="text-muted-foreground">
        {' '}
        (target {targetPct}/{100 - targetPct}
        {deltaPts === null
          ? ''
          : deltaPts === 0
            ? ', on target'
            : `, ${Math.abs(deltaPts)} pts ${deltaPts > 0 ? 'above' : 'below'}`}
        )
      </span>
    </span>
  ) : null;

  const renderTooltip = (props: TooltipContentProps) => {
    if (!props.active || !props.payload?.length) return null;
    const ws = String(props.label ?? '');
    const w = weeks.find((x) => x.week_start === ws);
    if (!w) return null;
    return (
      <TooltipShell
        title={`Week ${fmtWeekRange(ws)}`}
        rows={[
          {
            key: 'c',
            label: `career · ${fmtMinutes(w.career_minutes)}`,
            value: fmtPct(w.career_share),
            color: careerColor,
          },
          {
            key: 'b',
            label: `business · ${fmtMinutes(w.business_minutes)}`,
            value: w.career_share === null ? '—' : fmtPct(1 - w.career_share),
            color: 'var(--viz-deemph)',
          },
        ]}
        footer={w.career_share === null ? 'No recorded work this week' : `Target ${targetPct}% career`}
      />
    );
  };

  const table = (
    <DataTable
      caption={`${title}, per week`}
      columns={[
        { key: 'week', label: 'Week' },
        { key: 'career', label: 'Career', numeric: true },
        { key: 'business', label: 'Business', numeric: true },
        { key: 'share', label: 'Career share', numeric: true },
      ]}
      rows={weeks.map((w) => ({
        _key: w.week_start,
        week: onWeekClick ? (
          <button
            type="button"
            className="hover:underline focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => onWeekClick(w.week_start)}
          >
            {fmtWeekRange(w.week_start)}
          </button>
        ) : (
          fmtWeekRange(w.week_start)
        ),
        career: fmtMinutes(w.career_minutes),
        business: fmtMinutes(w.business_minutes),
        share: fmtPct(w.career_share),
      }))}
    />
  );

  const height = Math.max(2, rows.length) * ROW_H + 34;

  return (
    <ChartCard
      title={title}
      subtitle={
        subtitle ??
        `Share of recorded work minutes. Target ${targetPct}% career / ${100 - targetPct}% business, judged weekly.`
      }
      headline={headline}
      table={table}
      legend={
        <Legend
          label={`${title} legend`}
          items={[
            { key: 'career', label: 'Career', color: careerColor },
            { key: 'business', label: 'Business', color: 'var(--viz-deemph)' },
            { key: 'target', label: `${targetPct}% target`, color: 'var(--viz-target)', kind: 'marker' },
          ]}
        />
      }
    >
      {rows.length === 0 ? (
        <EmptyState>No recorded work yet.</EmptyState>
      ) : (
        <div style={{ height }}>
          <p className="sr-only">
            {current
              ? `This week career share is ${fmtPct(current.career_share)} against a ${targetPct}% target.`
              : ''}
          </p>
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 500, height }}>
            <BarChart
              data={rows}
              layout="vertical"
              margin={{ top: 18, right: 44, bottom: 0, left: 0 }}
              barSize={18}
              onClick={(s) => {
                if (onWeekClick && s && s.activeLabel != null) onWeekClick(String(s.activeLabel));
              }}
              style={{ cursor: onWeekClick ? 'pointer' : undefined }}
            >
              <CartesianGrid horizontal={false} stroke="var(--viz-grid)" />
              <XAxis
                type="number"
                domain={[0, 100]}
                ticks={[0, 20, 40, 60, 80, 100]}
                tickFormatter={(v: number) => `${v}%`}
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 11, fill: 'var(--viz-muted)' }}
                height={22}
              />
              <YAxis
                type="category"
                dataKey="week_start"
                tickLine={false}
                axisLine={false}
                width={96}
                tick={(p: {
                  x: number | string;
                  y: number | string;
                  payload: { value: string; index: number };
                }) => {
                  const row = rows.find((r) => r.week_start === p.payload.value);
                  return (
                    <text
                      x={Number(p.x)}
                      y={Number(p.y)}
                      dy={4}
                      textAnchor="end"
                      fontSize={11}
                      fontWeight={row?.current ? 600 : 400}
                      style={{ fill: row?.current ? 'var(--viz-ink)' : 'var(--viz-muted)' }}
                    >
                      {fmtWeekRange(p.payload.value)}
                    </text>
                  );
                }}
              />
              <Tooltip
                content={renderTooltip}
                cursor={{ fill: 'var(--viz-border)' }}
                isAnimationActive={false}
                wrapperStyle={{ outline: 'none', zIndex: 10 }}
              />
              <Bar
                dataKey="career"
                stackId="a"
                name="Career"
                isAnimationActive={false}
                shape={(sp: { x?: number; y?: number; width?: number; height?: number; payload?: Row }) => (
                  <Segment
                    {...sp}
                    fill={careerColor}
                    opacity={sp.payload?.current ? 1 : 0.55}
                    isEnd={(sp.payload?.business ?? 0) === 0}
                    orientation="horizontal"
                  />
                )}
              />
              <Bar
                dataKey="business"
                stackId="a"
                name="Business"
                isAnimationActive={false}
                shape={(sp: { x?: number; y?: number; width?: number; height?: number; payload?: Row }) => (
                  <Segment {...sp} fill="var(--viz-deemph)" isEnd orientation="horizontal" />
                )}
                label={(lp: {
                  x?: number | string;
                  y?: number | string;
                  width?: number | string;
                  height?: number | string;
                  index?: number;
                }) => {
                  const row = rows[lp.index ?? -1];
                  if (!row) return null;
                  // share label after the full (100%) bar end; empty weeks have no bar so anchor at the plot's right edge
                  return (
                    <text
                      key={`share-${row.week_start}`}
                      x={Number(lp.x) + Number(lp.width) + 8}
                      y={Number(lp.y) + Number(lp.height) / 2}
                      dy={4}
                      fontSize={11}
                      fontWeight={row.current ? 600 : 400}
                      className="viz-tabular"
                      style={{ fill: row.current ? 'var(--viz-ink)' : 'var(--viz-ink-2)' }}
                    >
                      {row.label}
                    </text>
                  );
                }}
              />
              <ReferenceLine
                x={targetPct}
                stroke="var(--viz-target)"
                strokeWidth={2}
                ifOverflow="extendDomain"
                label={{
                  value: `${targetPct}% target`,
                  position: 'top',
                  fontSize: 10,
                  fill: 'var(--viz-ink-2)',
                }}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </ChartCard>
  );
}
