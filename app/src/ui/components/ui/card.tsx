import * as React from 'react';
import { cn } from '../../lib/utils';

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('rounded-xl border border-border bg-card text-card-foreground shadow-card', className)}
      {...props}
    />
  );
}

/** Small uppercase section eyebrow used by Today cards ("NOW", "NEXT", "CHECK-IN"). */
export function Eyebrow({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn('text-[11px] font-semibold uppercase tracking-[0.08em] text-faint-foreground', className)}
      {...props}
    />
  );
}
