import { useId, useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts';
import type { DayPlanVsRecorded, LocalDate, ProjectMeta } from './types';
import { fmtDayLong, fmtDayMonth, fmtHoursTick, fmtMinutes, fmtWeekday } from './format';
import {
  ChartCard,
  DataTable,
  EmptyState,
  Legend,
  TooltipShell,
  UntrackedPatternDef,
  type LegendItem,
  type TooltipRow,
} from './primitives';
import { Segment } from './shapes';
import { hourTicks } from './scale';

export interface PlannedVsRecordedProps {
  days: DayPlanVsRecorded[];
  /** Project metadata in display/stack order (career first). Unknown ids fall back to grey "Other". */
  projects: ProjectMeta[];
  title?: string;
  subtitle?: string;
  /** Plot height in px (x-axis band included). */
  height?: number;
  onDayClick?: (date: LocalDate) => void;
}

const UNTRACKED_KEY = 'r__untracked';
const BAR = 16;
const BAR_GAP = 4;

type Row = Record<string, number | string> & { date: string; _pEnd: string; _rEnd: string };

export function PlannedVsRecorded({
  days,
  projects,
  title = 'Planned vs recorded',
  subtitle = 'Work minutes per day by project. Untracked = planned minutes with nothing recorded.',
  height = 260,
  onDayClick,
}: PlannedVsRecordedProps) {
  const patternId = `untracked-${useId().replace(/:/g, '')}`;
  const projectIds = useMemo(() => {
    const known = projects.map((p) => p.id);
    const extra = new Set<string>();
    for (const d of days) {
      for (const id of [...Object.keys(d.planned_by_project), ...Object.keys(d.recorded_by_project)]) {
        if (!known.includes(id)) extra.add(id);
      }
    }
    return [...known, ...extra];
  }, [days, projects]);

  const meta = (id: string): ProjectMeta =>
    projects.find((p) => p.id === id) ?? { id, name: 'Other', area: 'business', color: 'var(--viz-muted)' };

  const rows: Row[] = useMemo(
    () =>
      days.map((d) => {
        const row: Row = { date: d.date, _pEnd: '', _rEnd: '' };
        for (const id of projectIds) {
          const p = d.planned_by_project[id] ?? 0;
          const r = d.recorded_by_project[id] ?? 0;
          row[`p_${id}`] = p;
          row[`r_${id}`] = r;
          if (p > 0) row._pEnd = `p_${id}`;
          if (r > 0) row._rEnd = `r_${id}`;
        }
        row[UNTRACKED_KEY] = d.untracked_minutes;
        if (d.untracked_minutes > 0) row._rEnd = UNTRACKED_KEY;
        return row;
      }),
    [days, projectIds],
  );

  const maxMin = Math.max(
    60,
    ...days.map((d) => Math.max(d.planned_minutes, d.recorded_minutes + d.untracked_minutes)),
  );
  const ticks = hourTicks(maxMin);

  const totals = days.reduce(
    (a, d) => ({
      planned: a.planned + d.planned_minutes,
      recorded: a.recorded + d.recorded_minutes,
      untracked: a.untracked + d.untracked_minutes,
    }),
    { planned: 0, recorded: 0, untracked: 0 },
  );

  const legendItems: LegendItem[] = [
    ...projectIds
      .filter((id) =>
        days.some((d) => (d.planned_by_project[id] ?? 0) + (d.recorded_by_project[id] ?? 0) > 0),
      )
      .map((id) => ({ key: id, label: meta(id).name, color: meta(id).color })),
    { key: 'untracked', label: 'Untracked', color: 'var(--viz-untracked)', kind: 'hatch' as const },
  ];

  const renderTooltip = (props: TooltipContentProps) => {
    if (!props.active || !props.payload?.length) return null;
    const date = String(props.label ?? '');
    const d = days.find((x) => x.date === date);
    if (!d) return null;
    const rowsOut: TooltipRow[] = [];
    for (const id of projectIds) {
      const p = d.planned_by_project[id] ?? 0;
      const r = d.recorded_by_project[id] ?? 0;
      if (p === 0 && r === 0) continue;
      rowsOut.push({
        key: id,
        label: `${meta(id).name} · plan ${fmtMinutes(p)}`,
        value: fmtMinutes(r),
        color: meta(id).color,
      });
    }
    rowsOut.push({
      key: 'untracked',
      label: 'untracked',
      value: fmtMinutes(d.untracked_minutes),
      color: 'var(--viz-untracked)',
      kind: 'hatch',
    });
    return (
      <TooltipShell
        title={fmtDayLong(date)}
        rows={rowsOut}
        footer={`Recorded ${fmtMinutes(d.recorded_minutes)} of ${fmtMinutes(d.planned_minutes)} planned`}
      />
    );
  };

  const table = (
    <DataTable
      caption={`${title}, per day`}
      columns={[
        { key: 'day', label: 'Day' },
        { key: 'planned', label: 'Planned', numeric: true },
        { key: 'recorded', label: 'Recorded', numeric: true },
        { key: 'untracked', label: 'Untracked', numeric: true },
        { key: 'byProject', label: 'Recorded by project' },
      ]}
      rows={days.map((d) => ({
        _key: d.date,
        day: onDayClick ? (
          <button
            type="button"
            className="underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => onDayClick(d.date)}
          >
            {fmtDayLong(d.date)}
          </button>
        ) : (
          fmtDayLong(d.date)
        ),
        planned: fmtMinutes(d.planned_minutes),
        recorded: fmtMinutes(d.recorded_minutes),
        untracked: fmtMinutes(d.untracked_minutes),
        byProject:
          projectIds
            .filter((id) => (d.recorded_by_project[id] ?? 0) > 0)
            .map((id) => `${meta(id).name} ${fmtMinutes(d.recorded_by_project[id] ?? 0)}`)
            .join(', ') || '—',
      }))}
    />
  );

  const headline = (
    <span className="viz-tabular">
      Planned <strong className="font-semibold text-foreground">{fmtMinutes(totals.planned)}</strong> ·
      recorded <strong className="font-semibold text-foreground">{fmtMinutes(totals.recorded)}</strong> ·
      untracked <strong className="font-semibold text-foreground">{fmtMinutes(totals.untracked)}</strong>
    </span>
  );

  return (
    <ChartCard
      title={title}
      subtitle={subtitle}
      headline={days.length ? headline : undefined}
      table={table}
      legend={
        days.length === 0 ? undefined : (
          <div className="flex flex-col gap-1.5">
            <Legend items={legendItems} label={`${title} legend`} />
            <p className="m-0 text-[11px] text-muted-foreground">
              Each day: <span className="text-muted-foreground">P</span> = plan (lighter),{' '}
              <span className="text-muted-foreground">R</span> = recorded + untracked.
            </p>
          </div>
        )
      }
    >
      {days.length === 0 ? (
        <EmptyState>No planned or recorded time in this range.</EmptyState>
      ) : (
        <div style={{ height }}>
          <p className="sr-only">
            {`${fmtMinutes(totals.recorded)} recorded of ${fmtMinutes(totals.planned)} planned; ${fmtMinutes(totals.untracked)} untracked. Focus the chart and use arrow keys to step through days, or switch to Table.`}
          </p>
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 600, height }}>
            <BarChart
              data={rows}
              margin={{ top: 8, right: 4, bottom: 0, left: -8 }}
              barSize={BAR}
              barGap={BAR_GAP}
              barCategoryGap="22%"
              onClick={(s) => {
                if (onDayClick && s && s.activeLabel != null) onDayClick(String(s.activeLabel));
              }}
              style={{ cursor: onDayClick ? 'pointer' : undefined }}
            >
              <defs>
                <UntrackedPatternDef id={patternId} />
              </defs>
              <CartesianGrid vertical={false} stroke="var(--viz-grid)" strokeWidth={1} />
              <XAxis
                dataKey="date"
                interval={0}
                tickLine={false}
                axisLine={{ stroke: 'var(--viz-axis)' }}
                height={50}
                tick={(p: { x: number | string; y: number | string; payload: { value: string } }) => {
                  const x = Number(p.x);
                  const y = Number(p.y);
                  const off = (BAR + BAR_GAP) / 2;
                  return (
                    <g>
                      <text
                        x={x - off}
                        y={y + 10}
                        textAnchor="middle"
                        fontSize={9}
                        style={{ fill: 'var(--viz-muted)' }}
                      >
                        P
                      </text>
                      <text
                        x={x + off}
                        y={y + 10}
                        textAnchor="middle"
                        fontSize={9}
                        style={{ fill: 'var(--viz-muted)' }}
                      >
                        R
                      </text>
                      {/* weekday over the date: fits seven days even on a phone-width chart */}
                      <text
                        x={x}
                        y={y + 24}
                        textAnchor="middle"
                        fontSize={11}
                        style={{ fill: 'var(--viz-ink-2)' }}
                      >
                        {fmtWeekday(p.payload.value)}
                      </text>
                      <text
                        x={x}
                        y={y + 37}
                        textAnchor="middle"
                        fontSize={10.5}
                        style={{ fill: 'var(--viz-muted)' }}
                      >
                        {fmtDayMonth(p.payload.value).split(' ')[0]}
                      </text>
                    </g>
                  );
                }}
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
              {projectIds.map((id) => (
                <Bar
                  key={`p_${id}`}
                  dataKey={`p_${id}`}
                  name={`${meta(id).name} planned`}
                  stackId="planned"
                  isAnimationActive={false}
                  shape={(sp: {
                    x?: number;
                    y?: number;
                    width?: number;
                    height?: number;
                    payload?: Row;
                    isActive?: boolean;
                  }) => (
                    <Segment
                      {...sp}
                      fill={meta(id).color}
                      opacity="var(--viz-planned-opacity)"
                      isEnd={sp.payload?._pEnd === `p_${id}`}
                      orientation="vertical"
                    />
                  )}
                />
              ))}
              {projectIds.map((id) => (
                <Bar
                  key={`r_${id}`}
                  dataKey={`r_${id}`}
                  name={`${meta(id).name} recorded`}
                  stackId="recorded"
                  isAnimationActive={false}
                  shape={(sp: {
                    x?: number;
                    y?: number;
                    width?: number;
                    height?: number;
                    payload?: Row;
                    isActive?: boolean;
                  }) => (
                    <Segment
                      {...sp}
                      fill={meta(id).color}
                      isEnd={sp.payload?._rEnd === `r_${id}`}
                      orientation="vertical"
                    />
                  )}
                />
              ))}
              <Bar
                dataKey={UNTRACKED_KEY}
                name="Untracked"
                stackId="recorded"
                isAnimationActive={false}
                shape={(sp: {
                  x?: number;
                  y?: number;
                  width?: number;
                  height?: number;
                  payload?: Row;
                  isActive?: boolean;
                }) => (
                  <Segment
                    {...sp}
                    fill={`url(#${patternId})`}
                    isEnd={sp.payload?._rEnd === UNTRACKED_KEY}
                    orientation="vertical"
                  />
                )}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </ChartCard>
  );
}
