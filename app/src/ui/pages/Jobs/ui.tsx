import type { ReactNode } from 'react';
import { ShieldAlert } from 'lucide-react';
import { Badge } from '../../components/ui/badge';
import { Card } from '../../components/ui/card';
import { cn } from '../../lib/utils';
import { NativeSelect } from '../Goals/ui';
import { STAGES, stageLabel } from './model';

export { Field, NativeSelect, Segmented } from '../Goals/ui';
export {
  dateLabel,
  dateTimeLabel,
  errorMessage,
  localDateInput,
  todayLocal,
  useTimezone,
} from '../Goals/format';

/** A titled card section ("Replies due · 2"). */
export function Section({
  title,
  count,
  action,
  children,
  testId,
  tone,
  className,
}: {
  title: string;
  count?: number;
  action?: ReactNode;
  children: ReactNode;
  testId?: string;
  tone?: 'attention';
  className?: string;
}) {
  return (
    <Card
      className={cn('flex flex-col', tone === 'attention' && 'border-warning/35', className)}
      data-testid={testId}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-2.5">
        <h2 className="flex items-center gap-2 text-[13px] font-semibold text-foreground">
          {title}
          {count !== undefined ? (
            <span
              className={cn(
                'tabular rounded-full px-1.5 text-[11px] font-medium',
                count && tone === 'attention'
                  ? 'bg-warning/15 text-warning'
                  : 'bg-surface-3 text-muted-foreground',
              )}
              data-testid={testId ? `${testId}-count` : undefined}
              data-value={count}
            >
              {count}
            </span>
          ) : null}
        </h2>
        {action}
      </div>
      <div className="flex flex-col">{children}</div>
    </Card>
  );
}

/** One-line empty state inside a section. */
export const Empty = ({ children }: { children: ReactNode }) => (
  <p className="px-4 py-3 text-[13px] text-faint-foreground">{children}</p>
);

const STAGE_TONE: Record<string, 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'ai'> = {
  saved: 'neutral',
  preparing: 'neutral',
  ready: 'ai',
  applied: 'info',
  screen: 'info',
  interview: 'warning',
  offer: 'success',
  rejected: 'danger',
  withdrawn: 'neutral',
};
export const StageBadge = ({ stage }: { stage: string }) => (
  <Badge tone={STAGE_TONE[stage] ?? 'neutral'} data-testid="job-stage-badge" data-value={stage}>
    {stageLabel(stage)}
  </Badge>
);

export function StageSelect({
  value,
  onChange,
  label,
  className,
}: {
  value: string;
  onChange: (s: (typeof STAGES)[number]) => void;
  label: string;
  className?: string;
}) {
  return (
    <NativeSelect
      aria-label={label}
      data-testid="job-stage-select"
      value={value}
      onChange={(e) => onChange(e.target.value as (typeof STAGES)[number])}
      className={cn('w-28', className)}
    >
      {STAGES.map((s) => (
        <option key={s} value={s}>
          {stageLabel(s)}
        </option>
      ))}
    </NativeSelect>
  );
}

/**
 * External content (job descriptions, emails) shown as inert text: no Markdown, no links (URLs are plain text and
 * never open by themselves), with a small "untrusted" label.
 */
export function UntrustedText({
  text,
  testId,
  maxHeight = 'max-h-80',
}: {
  text: string;
  testId?: string;
  maxHeight?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex items-center gap-1 text-[11px] text-faint-foreground">
        <ShieldAlert className="size-3" /> External content: shown as text, links are not opened.
      </span>
      <pre
        data-testid={testId}
        className={cn(
          'overflow-auto whitespace-pre-wrap break-words rounded-lg border bg-surface-2/60 px-3 py-2 font-sans text-[13px] leading-relaxed text-foreground/90 select-text',
          maxHeight,
        )}
      >
        {text}
      </pre>
    </div>
  );
}

/** "Unknown" stays visible (DECISIONS: unknown is never assumed). */
export const Unknown = ({ children = 'Unknown' }: { children?: ReactNode }) => (
  <Badge tone="warning" className="font-normal">
    {children}
  </Badge>
);

/** small label/value pair */
export function KV({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[11px] font-medium uppercase tracking-wide text-faint-foreground">{k}</dt>
      <dd className="text-[13px] text-foreground">{children}</dd>
    </div>
  );
}

/** compact clickable list row */
export function ListRow({
  children,
  onClick,
  testId,
  id,
  className,
}: {
  children: ReactNode;
  onClick?: () => void;
  testId?: string;
  id?: string;
  className?: string;
}) {
  const cls = cn(
    'flex w-full items-center gap-3 border-b border-border/50 px-4 py-2.5 text-left last:border-b-0',
    onClick && 'outline-none hover:bg-surface-2/70 focus-visible:bg-surface-2/70',
    className,
  );
  return onClick ? (
    <button type="button" onClick={onClick} className={cls} data-testid={testId} data-id={id}>
      {children}
    </button>
  ) : (
    <div className={cls} data-testid={testId} data-id={id}>
      {children}
    </div>
  );
}
