import { cn } from '../../lib/utils';

/** Thin meter. `value`/`max` may exceed 1 (over-commit) — the bar clamps, the label should say the truth. */
export function Meter({
  value,
  max,
  marker,
  className,
  barClassName,
  label,
}: {
  value: number;
  max: number;
  /** Optional 0..1 position of a target marker */
  marker?: number;
  className?: string;
  barClassName?: string;
  label: string;
}) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      className={cn('relative h-1.5 w-full overflow-hidden rounded-full bg-surface-3', className)}
    >
      <div
        className={cn('h-full rounded-full bg-project transition-[width] duration-500', barClassName)}
        style={{ width: `${ratio * 100}%` }}
      />
      {marker != null && (
        <div
          className="absolute inset-y-0 w-0.5 bg-foreground/60"
          style={{ left: `calc(${Math.min(1, marker) * 100}% - 1px)` }}
          aria-hidden
        />
      )}
    </div>
  );
}
