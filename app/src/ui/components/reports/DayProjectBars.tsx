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
import type { DeviationEvent, EvidenceRef, Id, ProjectDayTotals, ProjectMeta } from './types';
import { fmtClock, fmtHoursTick, fmtMinutes } from './format';
import {
  ChartCard,
  DataTable,
  EmptyState,
  EvidenceChip,
  Legend,
  TooltipShell,
  UntrackedPatternDef,
} from './primitives';
import { Segment } from './shapes';
import { hourTicks } from './scale';

export interface DayProjectBarsProps {
  totals: ProjectDayTotals[];
  /** Planned − recorded for the day; drawn as its own hatched row, never hidden. */
  untracked_minutes: number;
  projects: ProjectMeta[];
  title?: string;
  subtitle?: string;
}

type Row = { id: string; name: string; color: string; planned: number; recorded: number; untracked: boolean };

const UNTRACKED_ROW = '__untracked';

/** Daily review: planned vs recorded per project (horizontal pairs), plus an explicit Untracked row. */
export function DayProjectBars({
  totals,
  untracked_minutes,
  projects,
  title = 'Planned vs recorded by project',
  subtitle = 'Today, work minutes. Lighter bar = plan, solid bar = recorded.',
}: DayProjectBarsProps) {
  const patternId = `untracked-${useId().replace(/:/g, '')}`;
  const meta = (id: Id) => projects.find((p) => p.id === id);
  const rows: Row[] = useMemo(() => {
    const order = new Map(projects.map((p, i) => [p.id, i]));
    const r = [...totals]
      .filter((t) => t.planned_minutes > 0 || t.recorded_minutes > 0)
      .sort((a, b) => (order.get(a.project_id) ?? 99) - (order.get(b.project_id) ?? 99))
      .map((t) => ({
        id: t.project_id,
        name: meta(t.project_id)?.name ?? 'Other',
        color: meta(t.project_id)?.color ?? 'var(--viz-muted)',
        planned: t.planned_minutes,
        recorded: t.recorded_minutes,
        untracked: false,
      }));
    r.push({
      id: UNTRACKED_ROW,
      name: 'Untracked',
      color: `url(#${patternId})`,
      planned: 0,
      recorded: untracked_minutes,
      untracked: true,
    });
    return r;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `meta` is derived from `projects`, which is listed
  }, [totals, projects, untracked_minutes, patternId]);

  const maxMin = Math.max(60, ...rows.map((r) => Math.max(r.planned, r.recorded)));
  const ticks = hourTicks(maxMin);
  const height = rows.length * 46 + 30;

  const renderTooltip = (props: TooltipContentProps) => {
    if (!props.active || !props.payload?.length) return null;
    const row = rows.find((r) => r.id === props.label);
    if (!row) return null;
    if (row.untracked)
      return (
        <TooltipShell
          title="Untracked"
          rows={[
            {
              key: 'u',
              label: 'planned with nothing recorded',
              value: fmtMinutes(row.recorded),
              color: 'var(--viz-untracked)',
              kind: 'hatch',
            },
          ]}
        />
      );
    return (
      <TooltipShell
        title={row.name}
        rows={[
          { key: 'r', label: 'recorded', value: fmtMinutes(row.recorded), color: row.color },
          { key: 'p', label: 'planned', value: fmtMinutes(row.planned), color: row.color, kind: 'faded' },
        ]}
      />
    );
  };

  const table = (
    <DataTable
      caption={title}
      columns={[
        { key: 'project', label: 'Project' },
        { key: 'planned', label: 'Planned', numeric: true },
        { key: 'recorded', label: 'Recorded', numeric: true },
      ]}
      rows={rows.map((r) => ({
        _key: r.id,
        project: r.name,
        planned: r.untracked ? '—' : fmtMinutes(r.planned),
        recorded: fmtMinutes(r.recorded),
      }))}
    />
  );

  return (
    <ChartCard
      title={title}
      subtitle={subtitle}
      table={table}
      legend={
        <Legend
          label={`${title} legend`}
          items={[
            ...rows.filter((r) => !r.untracked).map((r) => ({ key: r.id, label: r.name, color: r.color })),
            { key: 'untracked', label: 'Untracked', color: 'var(--viz-untracked)', kind: 'hatch' as const },
          ]}
        />
      }
    >
      {rows.length === 1 && untracked_minutes === 0 ? (
        <EmptyState>Nothing planned or recorded today.</EmptyState>
      ) : (
        <div style={{ height }}>
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 500, height }}>
            <BarChart
              data={rows}
              layout="vertical"
              margin={{ top: 4, right: 52, bottom: 0, left: 0 }}
              barSize={12}
              barGap={2}
            >
              <defs>
                <UntrackedPatternDef id={patternId} />
              </defs>
              <CartesianGrid horizontal={false} stroke="var(--viz-grid)" />
              <XAxis
                type="number"
                ticks={ticks}
                domain={[0, ticks[ticks.length - 1] ?? maxMin]}
                tickFormatter={fmtHoursTick}
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 11, fill: 'var(--viz-muted)' }}
                height={22}
              />
              <YAxis
                type="category"
                dataKey="id"
                tickLine={false}
                axisLine={false}
                width={92}
                tick={(p: { x: number | string; y: number | string; payload: { value: string } }) => {
                  const row = rows.find((r) => r.id === p.payload.value);
                  return (
                    <text
                      x={Number(p.x)}
                      y={Number(p.y)}
                      dy={4}
                      textAnchor="end"
                      fontSize={11}
                      style={{ fill: row?.untracked ? 'var(--viz-muted)' : 'var(--viz-ink-2)' }}
                    >
                      {row?.name}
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
                dataKey="planned"
                name="Planned"
                isAnimationActive={false}
                shape={(sp: { x?: number; y?: number; width?: number; height?: number; payload?: Row }) => (
                  <Segment
                    {...sp}
                    fill={sp.payload?.color ?? 'var(--viz-muted)'}
                    opacity="var(--viz-planned-opacity)"
                    isEnd
                    orientation="horizontal"
                  />
                )}
              />
              <Bar
                dataKey="recorded"
                name="Recorded"
                isAnimationActive={false}
                label={{
                  position: 'right',
                  fontSize: 11,
                  fill: 'var(--viz-ink-2)',
                  formatter: (v: unknown) => fmtMinutes(Number(v)),
                }}
                shape={(sp: { x?: number; y?: number; width?: number; height?: number; payload?: Row }) => (
                  <Segment
                    {...sp}
                    fill={sp.payload?.color ?? 'var(--viz-muted)'}
                    isEnd
                    orientation="horizontal"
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

/* ------------------------------------------------------------------ deviation events */

export interface DeviationListProps {
  events: DeviationEvent[];
  projects: ProjectMeta[];
  timeZone?: string;
  onEvidenceClick: (ref: EvidenceRef) => void;
  title?: string;
}

/** SPEC §9 deviation events: ≥ 10 min recorded that differ from the plan, with the reason from the check-in. */
export function DeviationList({
  events,
  projects,
  timeZone,
  onEvidenceClick,
  title = 'Where the day differed from the plan',
}: DeviationListProps) {
  const p = (id: Id | null) => projects.find((x) => x.id === id);
  return (
    <section
      aria-label={title}
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-surface p-4 sm:p-5"
    >
      <h3 className="m-0 text-sm font-semibold text-foreground">{title}</h3>
      {events.length === 0 ? (
        <p className="m-0 text-sm text-muted-foreground">The recorded day followed the plan.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {events.map((e) => {
            const planned = p(e.planned_project_id);
            const recorded = p(e.recorded_project_id);
            return (
              <li
                key={e.id}
                data-testid="review-deviation"
                data-start={e.start_at}
                data-minutes={e.minutes}
                data-block-id={e.evidence.find((r) => r.type === 'block')?.id}
                data-checkin-id={e.evidence.find((r) => r.type === 'checkin')?.id}
                className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm"
              >
                <span className="viz-tabular pt-px text-xs text-muted-foreground">
                  {fmtClock(e.start_at, timeZone)}–{fmtClock(e.end_at, timeZone)}
                </span>
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-x-1.5 text-foreground">
                    <span className="inline-flex items-center gap-1 text-muted-foreground">
                      <span
                        aria-hidden
                        className="size-2 rounded-full opacity-50"
                        style={{ background: planned?.color ?? 'var(--viz-muted)' }}
                      />
                      {e.planned_title ?? planned?.name ?? 'Unplanned'}
                    </span>
                    <span aria-hidden className="text-muted-foreground">
                      →
                    </span>
                    <span className="sr-only">became</span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        aria-hidden
                        className="size-2 rounded-full"
                        style={{ background: recorded?.color ?? 'var(--viz-muted)' }}
                      />
                      {e.recorded_label ?? recorded?.name ?? 'Unknown'}
                    </span>
                    <span className="viz-tabular text-xs text-muted-foreground">
                      · {fmtMinutes(e.minutes)}
                    </span>
                  </div>
                  {e.reason ? <p className="m-0 text-xs text-muted-foreground">“{e.reason}”</p> : null}
                  {e.evidence.length ? (
                    <div className="flex flex-wrap gap-1">
                      {e.evidence.map((ref) => (
                        <EvidenceChip
                          key={`${ref.type}:${ref.id}`}
                          evidence={ref}
                          onClick={onEvidenceClick}
                        />
                      ))}
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
