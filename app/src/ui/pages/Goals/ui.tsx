import type { ReactNode } from 'react';
import { inputClass } from '../../components/ui/input';
import { cn } from '../../lib/utils';

/** Native select styled like the kit inputs (simple, keyboard friendly, testable). */
export function NativeSelect({
  className,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement> & { className?: string }) {
  return <select className={cn(inputClass, 'h-8 px-2 pr-6 text-[13px]', className)} {...props} />;
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
      {hint ? <span className="text-[11px] text-faint-foreground">{hint}</span> : null}
    </label>
  );
}

/** Segmented control (two to five options). */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  testId,
  label,
  fill,
}: {
  value: T;
  options: { value: T; label: string; count?: number }[];
  onChange: (v: T) => void;
  testId?: string;
  label: string;
  /** On phones, stretch to the container width with equal segments. */
  fill?: boolean;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn('inline-flex rounded-lg border bg-surface p-0.5', fill && 'max-sm:flex max-sm:w-full')}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          data-testid={testId ? `${testId}-${o.value}` : undefined}
          onClick={() => onChange(o.value)}
          className={cn(
            'flex items-center gap-1.5 rounded-md px-3 py-1 text-[13px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-9',
            fill && 'max-sm:flex-1 max-sm:justify-center max-sm:px-2',
            o.value === value && 'bg-secondary text-foreground shadow-card',
          )}
        >
          {o.label}
          {o.count ? <span className="tabular text-[11px] text-faint-foreground">{o.count}</span> : null}
        </button>
      ))}
    </div>
  );
}
