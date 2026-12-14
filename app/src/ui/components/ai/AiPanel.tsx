import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Sparkles, X } from 'lucide-react';
import { Button } from '../ui/button';
import { Kbd } from '../ui/kbd';
import { ProposalDiffCard } from './ProposalDiffCard';
import { ToolResultChip } from './ToolResultChip';
import { cn } from '../../lib/utils';
import type { ChatMessageVM, ProjectRef } from '../../types';

export interface AiPanelProps {
  messages: ChatMessageVM[];
  projects: ProjectRef[];
  onSend: (text: string) => void;
  onUndo: (toolResultId: string) => void;
  onApplyProposal: (id: string) => void;
  onDiscardProposal: (id: string) => void;
  onPreviewOnTimeline?: (id: string) => void;
  onRefClick?: (id: string) => void;
  onClose: () => void;
  busy?: boolean;
  /** e.g. "12 of 50 auto requests today" */
  usageLabel?: string;
  suggestions?: string[];
  className?: string;
}

export function AiPanel({
  messages,
  projects,
  onSend,
  onUndo,
  onApplyProposal,
  onDiscardProposal,
  onPreviewOnTimeline,
  onRefClick,
  onClose,
  busy,
  usageLabel,
  suggestions = [],
  className,
}: AiPanelProps) {
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [messages.length, busy]);
  const send = (t = text) => {
    const v = t.trim();
    if (!v || busy) return;
    onSend(v);
    setText('');
  };
  return (
    <aside
      aria-label="AI assistant"
      className={cn('flex h-full w-full flex-col border-l border-border bg-surface', className)}
    >
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3">
        <Sparkles className="size-4 text-ai" aria-hidden />
        <h2 className="text-sm font-semibold">Assistant</h2>
        <Kbd keys={['⌘', 'J']} />
        <Button
          size="icon-sm"
          variant="ghost"
          className="ml-auto"
          aria-label="Close assistant"
          onClick={onClose}
        >
          <X />
        </Button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4" role="log" aria-live="polite">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <p className="max-w-56 text-sm text-muted-foreground">
              Ask about your time, or tell me what to change.
            </p>
            <Button size="sm" variant="ai" data-testid="ai-plan-my-day" onClick={() => send('Plan my day')}>
              <Sparkles /> Plan my day
            </Button>
          </div>
        ) : (
          <ol className="flex flex-col gap-4">
            {messages.map((m) => (
              <li
                key={m.id}
                data-testid="ai-message"
                data-role={m.role}
                className={cn('flex flex-col gap-2', m.role === 'user' ? 'items-end' : 'items-start')}
              >
                <div
                  className={cn(
                    'max-w-[92%] text-sm leading-relaxed',
                    m.role === 'user'
                      ? 'rounded-2xl rounded-br-md bg-surface-3 px-3 py-2 text-foreground'
                      : 'text-foreground',
                  )}
                >
                  {m.text}
                </div>
                {m.toolResults?.length ? (
                  <div className="flex w-full flex-col gap-1">
                    {m.toolResults.map((r) => (
                      <ToolResultChip key={r.id} result={r} onUndo={onUndo} />
                    ))}
                  </div>
                ) : null}
                {m.proposal ? (
                  <div className="w-full">
                    <ProposalDiffCard
                      proposal={m.proposal}
                      projects={projects}
                      onApply={onApplyProposal}
                      onDiscard={onDiscardProposal}
                      onPreviewOnTimeline={onPreviewOnTimeline}
                    />
                  </div>
                ) : null}
                {m.refs?.length ? (
                  <div className="flex flex-wrap gap-1">
                    {m.refs.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => onRefClick?.(r.id)}
                        className="rounded border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {r.label} ↗
                      </button>
                    ))}
                  </div>
                ) : null}
              </li>
            ))}
            {busy && (
              <li
                className="flex items-center gap-1.5 text-xs text-muted-foreground"
                aria-label="Assistant is thinking"
              >
                <span className="size-1.5 animate-bounce rounded-full bg-ai [animation-delay:-0.2s]" />
                <span className="size-1.5 animate-bounce rounded-full bg-ai [animation-delay:-0.1s]" />
                <span className="size-1.5 animate-bounce rounded-full bg-ai" />
              </li>
            )}
          </ol>
        )}
        <div ref={end} />
      </div>

      <div className="shrink-0 border-t border-border p-3">
        {suggestions.length > 0 && messages.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1">
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => send(s)}
                className="rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground outline-none hover:bg-surface-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                {s}
              </button>
            ))}
          </div>
        )}
        <form
          className="relative"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <textarea
            data-testid="ai-input"
            value={text}
            rows={2}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            placeholder="Move Client work after my interview…"
            aria-label="Message the assistant"
            className="block w-full resize-none rounded-lg border border-input bg-surface-2 py-2 pr-10 pl-3 text-sm outline-none placeholder:text-faint-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
          />
          <Button
            type="submit"
            size="icon-xs"
            className="absolute right-2 bottom-2"
            aria-label="Send"
            data-testid="ai-send"
            disabled={!text.trim() || busy}
          >
            <ArrowUp />
          </Button>
        </form>
        {usageLabel ? (
          <p className="mt-1.5 text-[11px] text-faint-foreground" data-testid="ai-usage">
            {usageLabel}
          </p>
        ) : null}
      </div>
    </aside>
  );
}
