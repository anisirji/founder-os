import { useState } from 'react';
import { ExternalLink, FlaskConical, RotateCcw } from 'lucide-react';
import { DEMO_REPO_URL, isDemo } from './flags';
import { resetDemo } from './storage';

/**
 * Live demo strip above the app header (rendered by the Shell; nothing outside the demo):
 * "Live demo — data stays in your browser", a link to the repository and "Reset demo" (asks once).
 */
export function DemoBanner() {
  const [confirming, setConfirming] = useState(false);
  if (!isDemo()) return null;
  return (
    <div
      className="flex shrink-0 items-center gap-2 border-b bg-primary/10 px-3 py-1 text-xs text-foreground max-sm:gap-1.5 max-sm:text-[11px]"
      role="status"
      data-testid="demo-banner"
    >
      <FlaskConical className="size-3.5 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0 truncate">
        <strong className="font-semibold">Live demo</strong>
        <span className="text-muted-foreground"> — data stays in your browser</span>
      </span>
      <div className="flex-1" />
      <a
        href={DEMO_REPO_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground hover:text-foreground max-sm:hidden"
      >
        GitHub <ExternalLink className="size-3" aria-hidden />
      </a>
      {confirming ? (
        <span className="flex items-center gap-1">
          <span className="text-muted-foreground max-sm:hidden">Start over with fresh data?</span>
          <button
            type="button"
            className="rounded bg-primary px-2 py-0.5 font-medium text-primary-foreground"
            onClick={() => resetDemo()}
            data-testid="demo-reset-confirm"
          >
            Reset
          </button>
          <button
            type="button"
            className="rounded px-2 py-0.5 text-muted-foreground hover:text-foreground"
            onClick={() => setConfirming(false)}
          >
            Cancel
          </button>
        </span>
      ) : (
        <button
          type="button"
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground hover:text-foreground"
          onClick={() => setConfirming(true)}
          data-testid="demo-reset"
        >
          <RotateCcw className="size-3" aria-hidden /> Reset demo
        </button>
      )}
    </div>
  );
}
