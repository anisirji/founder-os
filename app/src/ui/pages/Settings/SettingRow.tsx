import { Children, isValidElement, type ReactNode } from 'react';
import { cn } from '@ui/lib/utils';
import { Switch } from '@ui/components/ui/switch';

/**
 * How the control sits when the settings panel is narrow (a phone, or the desktop window with the AI panel open:
 * the panel's `@container` is under 32rem, see Settings/index.tsx). From 32rem up it is on the right of the label.
 * - `inline`: stays on the right (switches, key caps, short values), as in iOS settings
 * - `full`: under the label at full width (inputs, selects, segmented groups; give an input `w-full @lg:w-48`)
 * - `below`: under the label at its own width (buttons, file pickers, read-only text). The default, except that
 *   a lone Switch (also one wrapped in a single span or div) is `inline`.
 */
export type SettingControl = 'inline' | 'full' | 'below';

const isSwitch = (node: ReactNode): boolean => {
  const only = Children.toArray(node);
  if (only.length !== 1 || !isValidElement(only[0])) return false;
  const el = only[0];
  return el.type === Switch || isSwitch((el.props as { children?: ReactNode }).children);
};

/** One labelled row inside a settings section. */
export function SettingRow({
  label,
  hint,
  control,
  children,
}: {
  label: string;
  hint?: string;
  control?: SettingControl;
  children: ReactNode;
}) {
  const mode = control ?? (isSwitch(children) ? 'inline' : 'below');
  return (
    <div
      className={cn(
        'flex rounded-lg border bg-card px-4 py-3 @lg:flex-row @lg:flex-wrap @lg:items-center @lg:justify-between @lg:gap-x-6 @lg:gap-y-3',
        mode === 'inline' ? 'flex-row items-center justify-between gap-4' : 'flex-col gap-3',
      )}
    >
      <div
        className={cn('flex min-w-0 flex-col gap-0.5 @lg:flex-1 @lg:basis-52', mode === 'inline' && 'flex-1')}
      >
        <span className="text-sm">{label}</span>
        {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
      </div>
      <div
        className={cn(
          'min-w-0 @lg:max-w-full @lg:shrink-0',
          // a 40px tap target around a switch (the switch itself is 20px tall)
          mode === 'inline' &&
            'shrink-0 [&_[role=switch]]:relative [&_[role=switch]]:after:absolute [&_[role=switch]]:after:-inset-2.5',
          mode === 'full' && 'w-full @lg:w-auto',
        )}
      >
        {children}
      </div>
    </div>
  );
}

/** Segmented radio group (theme, provider, cadence): equal 36px segments filling the row on narrow panels. */
export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
  testId,
  dataValue,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string; testId?: string }>;
  onChange: (value: T) => void;
  testId?: string;
  dataValue?: string;
}) {
  return (
    <div
      className="flex w-full rounded-md border p-0.5 @lg:w-auto"
      role="radiogroup"
      aria-label={label}
      data-testid={testId}
      data-value={dataValue}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          data-value={o.value}
          data-testid={o.testId}
          onClick={() => onChange(o.value)}
          className={cn(
            'h-9 flex-1 rounded px-2.5 text-xs whitespace-nowrap text-muted-foreground @lg:h-auto @lg:flex-none @lg:px-3 @lg:py-1',
            value === o.value && 'bg-secondary text-foreground',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
