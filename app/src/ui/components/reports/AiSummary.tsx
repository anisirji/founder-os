import type { ApplyState, EvidenceRef, ReviewSummary, SuggestedChange } from './types';
import { EvidenceChip, cx } from './primitives';

export const MAX_CLAIMS = 5;

export type SummaryState = 'ready' | 'loading' | 'unavailable' | 'error';

export interface AiSummaryProps {
  summary: ReviewSummary | null;
  state?: SummaryState;
  /** Shown when state = 'unavailable' (e.g. "Add an AI key in Settings to get a written review."). */
  unavailableMessage?: string;
  onEvidenceClick: (ref: EvidenceRef) => void;
  onRetry?: () => void;
  title?: string;
}

/**
 * AI review text: at most 5 sentences. Each claim is plain text (never HTML) followed by evidence chips
 * that call onEvidenceClick(ref). A claim with no evidence is flagged as unlinked rather than hidden.
 */
export function AiSummary({
  summary,
  state = 'ready',
  unavailableMessage = 'No written review yet. The numbers above are computed locally and are complete without it.',
  onEvidenceClick,
  onRetry,
  title = 'Summary',
}: AiSummaryProps) {
  const claims = summary?.claims.slice(0, MAX_CLAIMS) ?? [];
  return (
    <section
      aria-label={title}
      data-testid="review-ai-summary"
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-surface p-4 sm:p-5"
    >
      <header className="flex items-baseline justify-between gap-3">
        <h3 className="m-0 text-sm font-semibold text-foreground">{title}</h3>
        <span className="text-[11px] text-muted-foreground">AI-written · every claim links to records</span>
      </header>

      {state === 'loading' ? (
        <div aria-live="polite" className="flex flex-col gap-2" aria-busy="true">
          <span className="sr-only">Writing the review…</span>
          {[92, 80, 86].map((w) => (
            <div key={w} className="h-3 animate-pulse rounded bg-surface-2" style={{ width: `${w}%` }} />
          ))}
        </div>
      ) : state === 'error' ? (
        <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
          <span>The review could not be written.</span>
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="rounded-md border border-border px-2.5 py-1 text-xs text-foreground hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              Retry
            </button>
          ) : null}
        </div>
      ) : state === 'unavailable' || claims.length === 0 ? (
        <p className="m-0 text-sm text-muted-foreground">{unavailableMessage}</p>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-2.5 p-0" aria-label="Review claims">
          {claims.map((c) => (
            <li key={c.id} className="text-sm leading-6 text-foreground">
              <span>{c.text}</span>{' '}
              {c.evidence.length ? (
                <span className="inline-flex flex-wrap gap-1 align-baseline">
                  {c.evidence.map((e) => (
                    <EvidenceChip key={`${e.type}:${e.id}`} evidence={e} onClick={onEvidenceClick} />
                  ))}
                </span>
              ) : (
                <span className="text-[11px] text-muted-foreground">(no linked records)</span>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ the one suggested change */

export interface SuggestionCardProps {
  suggestion: SuggestedChange | null;
  applyState?: ApplyState;
  onApply: (s: SuggestedChange) => void;
  onEvidenceClick: (ref: EvidenceRef) => void;
  /** Shown after Apply succeeds (the change is undoable via the command bus). */
  onUndo?: (s: SuggestedChange) => void;
  errorMessage?: string;
}

/** Exactly one suggested change with an Apply button. */
export function SuggestionCard({
  suggestion,
  applyState = 'idle',
  onApply,
  onEvidenceClick,
  onUndo,
  errorMessage,
}: SuggestionCardProps) {
  return (
    <section
      aria-label="Suggested change"
      data-testid="review-suggestion"
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-surface p-4 sm:p-5"
    >
      <header className="flex items-baseline justify-between gap-3">
        <h3 className="m-0 text-sm font-semibold text-foreground">One change to try</h3>
      </header>
      {!suggestion ? (
        <p className="m-0 text-sm text-muted-foreground">No change suggested for this period.</p>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <p className="m-0 text-sm font-medium text-foreground">{suggestion.title}</p>
            <p className="m-0 text-sm leading-6 text-muted-foreground">{suggestion.rationale}</p>
            {suggestion.evidence.length ? (
              <div className="flex flex-wrap gap-1">
                {suggestion.evidence.map((e) => (
                  <EvidenceChip key={`${e.type}:${e.id}`} evidence={e} onClick={onEvidenceClick} />
                ))}
              </div>
            ) : null}
          </div>
          <div className="mt-auto flex items-center gap-3 pt-1" aria-live="polite">
            {applyState === 'applied' ? (
              <>
                <span className="inline-flex items-center gap-1.5 text-sm text-foreground">
                  <svg aria-hidden width="14" height="14" viewBox="0 0 12 12">
                    <circle cx="6" cy="6" r="6" style={{ fill: 'var(--viz-good)' }} />
                    <path
                      d="M3.4 6.2l1.8 1.8 3.4-3.6"
                      fill="none"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      style={{ stroke: 'var(--viz-surface)' }}
                    />
                  </svg>
                  Applied
                </span>
                {onUndo ? (
                  <button
                    type="button"
                    onClick={() => onUndo(suggestion)}
                    className="rounded-md px-2 py-1 text-xs text-muted-foreground underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    Undo
                  </button>
                ) : null}
              </>
            ) : (
              <button
                type="button"
                data-testid="review-suggestion-apply"
                onClick={() => onApply(suggestion)}
                disabled={applyState === 'applying'}
                className={cx(
                  'rounded-lg bg-primary px-3.5 py-1.5 text-sm font-medium text-primary-foreground outline-none',
                  'hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--viz-surface)]',
                  'disabled:cursor-progress disabled:opacity-60',
                )}
              >
                {applyState === 'applying' ? 'Applying…' : (suggestion.apply_label ?? 'Apply')}
              </button>
            )}
            {applyState === 'error' ? (
              <span role="alert" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <svg aria-hidden width="12" height="12" viewBox="0 0 12 12">
                  <circle cx="6" cy="6" r="6" style={{ fill: 'var(--viz-critical)' }} />
                  <path
                    d="M6 3v3.6M6 8.6v.2"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    style={{ stroke: '#fff' }}
                  />
                </svg>
                {errorMessage ?? 'Could not apply. Nothing was changed.'}
              </span>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}
