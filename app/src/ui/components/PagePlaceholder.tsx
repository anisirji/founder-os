import type { ReactNode } from 'react';

/** Shared page frame: title row + content. Pages keep one primary action (SPEC §12.1). */
export function PageFrame({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5 px-4 py-5 sm:gap-6 sm:px-8 sm:py-8">
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h1 className="text-xl font-semibold tracking-tight" data-testid="page-title">
          {title}
        </h1>
        {action}
      </div>
      {children}
    </div>
  );
}

/** Empty state: one sentence and (optionally) one button (SPEC §12.1). */
export function EmptyState({ text, action }: { text: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-12 text-center text-sm text-muted-foreground sm:py-16">
      <p>{text}</p>
      {action}
    </div>
  );
}
