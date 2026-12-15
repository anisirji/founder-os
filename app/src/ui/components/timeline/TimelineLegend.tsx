import { Lock, Sparkles } from 'lucide-react';
import { cn } from '../../lib/utils';

const Swatch = ({ className, colorKey = 'career' }: { className: string; colorKey?: string }) => (
  <span data-project={colorKey} className={cn('inline-block h-3 w-5 rounded-[3px]', className)} aria-hidden />
);

/** A thin divider; on phones it breaks the line instead, so each group gets its own row. */
const Divider = () => <span className="h-3 w-px bg-border max-sm:h-0 max-sm:basis-full" aria-hidden />;

/** Explains lane and source styles. Colours are illustrated with the Career hue. */
export function TimelineLegend({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-muted-foreground',
        className,
      )}
      aria-label="Legend"
    >
      <span className="flex items-center gap-1.5">
        <Swatch className="src-plan" /> Plan
      </span>
      <span className="flex items-center gap-1.5">
        <Lock className="size-3" aria-hidden /> Fixed
      </span>
      <Divider />
      <span className="text-faint-foreground">Recorded:</span>
      <span className="flex items-center gap-1.5">
        <Swatch className="src-confirmed" /> confirmed
      </span>
      <span className="flex items-center gap-1.5">
        <Swatch className="src-timer" /> timer
      </span>
      <span className="flex items-center gap-1.5">
        <Swatch className="src-suggested" /> suggested
      </span>
      <span className="flex items-center gap-1.5">
        <Swatch className="src-unknown" colorKey="unknown" /> unknown
      </span>
      <Divider />
      <span className="flex items-center gap-1.5">
        <span
          data-project="career"
          className="ani-block-ghost inline-block h-3 w-5 rounded-[3px]"
          aria-hidden
        />
        <Sparkles className="size-3 text-ai" aria-hidden /> proposed
      </span>
      <span className="flex items-center gap-1.5">
        <span className="ani-block-superseded inline-block h-3 w-5 rounded-[3px]" aria-hidden /> original plan
      </span>
    </div>
  );
}
