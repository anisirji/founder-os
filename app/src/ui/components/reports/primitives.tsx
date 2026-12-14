import { useId, useState, type ReactNode } from 'react';
import type { EvidenceRef } from './types';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/* ------------------------------------------------------------------ hatch pattern for untracked time */

/** Shared SVG <pattern> for untracked/unknown time. Render once inside each chart's <defs>. */
export function UntrackedPatternDef({ id }: { id: string }) {
  return (
    <pattern id={id} patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
      <rect width="6" height="6" style={{ fill: 'var(--viz-untracked)' }} />
      <line x1="0" y1="0" x2="0" y2="6" style={{ stroke: 'var(--viz-untracked-ink)', strokeWidth: 1.5 }} />
    </pattern>
  );
}

/* ------------------------------------------------------------------ legend */

export type LegendKind = 'rect' | 'line' | 'hatch' | 'faded' | 'marker';

export interface LegendItem {
  key: string;
  label: string;
  color: string;
  kind?: LegendKind;
}

function Swatch({ color, kind = 'rect' }: { color: string; kind?: LegendKind }) {
  if (kind === 'line')
    return (
      <span aria-hidden className="inline-block h-[2px] w-3.5 rounded-full" style={{ background: color }} />
    );
  if (kind === 'marker')
    return (
      <span aria-hidden className="inline-block h-3 w-[2px] rounded-full" style={{ background: color }} />
    );
  if (kind === 'hatch')
    return (
      <span
        aria-hidden
        className="inline-block size-2.5 rounded-[2px]"
        style={{
          background: `repeating-linear-gradient(135deg, var(--viz-untracked-ink) 0 1.5px, var(--viz-untracked) 1.5px 4px)`,
        }}
      />
    );
  return (
    <span
      aria-hidden
      className="inline-block size-2.5 rounded-[2px]"
      style={{ background: color, opacity: kind === 'faded' ? 'var(--viz-planned-opacity)' : 1 }}
    />
  );
}

export function Legend({ items, label = 'Legend' }: { items: LegendItem[]; label?: string }) {
  return (
    <ul
      aria-label={label}
      className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground"
    >
      {items.map((it) => (
        <li key={it.key} className="flex items-center gap-1.5">
          <Swatch color={it.color} kind={it.kind} />
          <span>{it.label}</span>
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------ chart card with table twin */

export interface ChartCardProps {
  title: string;
  subtitle?: ReactNode;
  /** Headline line under the title (e.g. "Career 62% · target 60%"). */
  headline?: ReactNode;
  legend?: ReactNode;
  /** The accessible table twin of the chart. */
  table: ReactNode;
  children: ReactNode;
  className?: string;
  defaultView?: 'chart' | 'table';
}

export function ChartCard({
  title,
  subtitle,
  headline,
  legend,
  table,
  children,
  className,
  defaultView = 'chart',
}: ChartCardProps) {
  const [view, setView] = useState<'chart' | 'table'>(defaultView);
  const titleId = useId();
  return (
    <figure
      aria-labelledby={titleId}
      className={cx(
        'viz-chart m-0 flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-surface p-4 sm:p-5',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id={titleId} className="m-0 text-sm font-semibold text-foreground">
            {title}
          </h3>
          {subtitle ? <p className="m-0 mt-0.5 text-xs text-muted-foreground">{subtitle}</p> : null}
        </div>
        <div
          role="group"
          aria-label={`${title} view`}
          className="flex shrink-0 rounded-md bg-surface-2 p-0.5 text-xs"
        >
          {(['chart', 'table'] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={cx(
                'rounded-[5px] px-2 py-1 capitalize outline-none focus-visible:ring-2 focus-visible:ring-ring',
                view === v
                  ? 'bg-surface text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-muted-foreground',
              )}
            >
              {v}
            </button>
          ))}
        </div>
      </div>
      {headline ? <div className="text-sm text-muted-foreground">{headline}</div> : null}
      {view === 'chart' ? (
        <>
          {children}
          {legend}
        </>
      ) : (
        <div className="max-h-80 overflow-auto rounded-md border border-border">{table}</div>
      )}
    </figure>
  );
}

/* ------------------------------------------------------------------ data table */

export function DataTable({
  caption,
  columns,
  rows,
}: {
  caption: string;
  columns: Array<{ key: string; label: string; numeric?: boolean }>;
  rows: Array<Record<string, ReactNode> & { _key: string }>;
}) {
  return (
    <table className="viz-tabular w-full border-collapse text-xs">
      <caption className="sr-only">{caption}</caption>
      <thead className="sticky top-0 bg-surface-2 text-muted-foreground">
        <tr>
          {columns.map((c) => (
            <th
              key={c.key}
              scope="col"
              className={cx('px-3 py-2 font-medium', c.numeric ? 'text-right' : 'text-left')}
            >
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="text-foreground">
        {rows.map((r) => (
          <tr key={r._key} className="border-t border-border">
            {columns.map((c, i) =>
              i === 0 ? (
                <th key={c.key} scope="row" className="px-3 py-1.5 text-left font-normal">
                  {r[c.key]}
                </th>
              ) : (
                <td key={c.key} className={cx('px-3 py-1.5', c.numeric ? 'text-right' : 'text-left')}>
                  {r[c.key]}
                </td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/* ------------------------------------------------------------------ tooltip shell */

export interface TooltipRow {
  key: string;
  label: string;
  value: string;
  color?: string;
  kind?: LegendKind;
}

/** Value leads, label follows; series keyed with a short line in the series colour. */
export function TooltipShell({
  title,
  rows,
  footer,
}: {
  title: string;
  rows: TooltipRow[];
  footer?: string;
}) {
  return (
    <div className="viz-tabular min-w-40 rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs shadow-lg">
      <div className="mb-1.5 font-medium text-muted-foreground">{title}</div>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {rows.map((r) => (
          <li key={r.key} className="flex items-center gap-2">
            {r.color ? (
              r.kind === 'hatch' ? (
                <Swatch color={r.color} kind="hatch" />
              ) : (
                <span
                  aria-hidden
                  className="inline-block h-[3px] w-3 rounded-full"
                  style={{
                    background: r.color,
                    opacity: r.kind === 'faded' ? 'var(--viz-planned-opacity)' : 1,
                  }}
                />
              )
            ) : null}
            <span className="font-semibold text-foreground">{r.value}</span>
            <span className="text-muted-foreground">{r.label}</span>
          </li>
        ))}
      </ul>
      {footer ? (
        <div className="mt-1.5 border-t border-border pt-1.5 text-muted-foreground">{footer}</div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ evidence chip */

const EVIDENCE_TYPE_LABEL: Record<EvidenceRef['type'], string> = {
  interval: 'Activity',
  block: 'Plan block',
  checkin: 'Check-in',
  session: 'Session',
  task: 'Task',
  goal: 'Goal',
  goal_progress: 'Progress',
  inbox_item: 'Inbox',
  review: 'Review',
};

export function EvidenceChip({
  evidence,
  onClick,
}: {
  evidence: EvidenceRef;
  onClick?: (ref: EvidenceRef) => void;
}) {
  const typeLabel = EVIDENCE_TYPE_LABEL[evidence.type];
  const text = evidence.label ?? `${typeLabel} ${evidence.id.slice(-6)}`;
  return (
    <button
      type="button"
      onClick={() => onClick?.(evidence)}
      title={`Open ${typeLabel.toLowerCase()} ${evidence.id}`}
      aria-label={`Evidence: ${typeLabel}, ${text}`}
      data-evidence-id={evidence.id}
      data-testid="review-evidence-link"
      data-ref={`${evidence.type}:${evidence.id}`}
      className="inline-flex max-w-full items-center gap-1 rounded-md border border-border bg-surface-2 px-1.5 py-0.5 align-baseline text-[11px] leading-4 text-muted-foreground outline-none hover:border-[var(--viz-muted)] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="text-muted-foreground">{typeLabel}</span>
      <span className="truncate">{text === typeLabel ? evidence.id.slice(-6) : text}</span>
    </button>
  );
}

/* ------------------------------------------------------------------ empty state */

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-32 items-center justify-center rounded-md border border-dashed border-border px-4 text-center text-xs text-muted-foreground">
      {children}
    </div>
  );
}
