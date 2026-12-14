import type { ReactNode } from 'react';

/** One labelled row inside a settings section. */
export function SettingRow({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 rounded-lg border bg-card px-4 py-3">
      <div className="flex flex-col gap-0.5">
        <span className="text-sm">{label}</span>
        {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
