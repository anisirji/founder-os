import { memo, useDeferredValue, useEffect, useRef } from 'react';
import { LoaderCircle, Sparkles, Undo2, WifiOff } from 'lucide-react';
import type { ChatMessageOut } from '@shared/chat';
import { cn } from '../lib/utils';
import { useChatThread } from '../hooks/chat';
import { ChatCards, type CardHandlers } from './cards/ChatCards';
import { Composer } from './Composer';
import { Markdown } from './Markdown';
import { useChatUi } from './store';
import type { LiveTurn } from './stream';
import { useChat, useChatEffects } from './useChat';

/** DECISIONS §24 suggested prompts (empty state). */
export const SUGGESTIONS = [
  'Plan my day',
  'Continue my job search',
  'What should I do now?',
  'How am I doing on 60/40 this week?',
  'Log 3 applications',
  'What did I do last Wednesday at 3pm?',
];

function Thinking() {
  return (
    <li
      className="flex items-center gap-2 text-xs text-muted-foreground"
      aria-label="Assistant is thinking"
      data-testid="chat-thinking"
    >
      <span className="flex size-6 items-center justify-center rounded-full bg-ai-soft">
        <Sparkles className="size-3.5 animate-pulse text-ai" />
      </span>
      <span className="flex gap-1">
        <span className="size-1.5 animate-bounce rounded-full bg-ai [animation-delay:-0.2s]" />
        <span className="size-1.5 animate-bounce rounded-full bg-ai [animation-delay:-0.1s]" />
        <span className="size-1.5 animate-bounce rounded-full bg-ai" />
      </span>
    </li>
  );
}

/** Re-parses only when the (deferred) text changes; the streamed text grows ≤ ~16 times a second. */
const LiveMarkdown = memo(function LiveMarkdown({ text }: { text: string }) {
  return <Markdown text={text} />;
});

/** The AI reply while it streams in (`chat:stream`); replaced by the persisted message when the turn ends. */
function LiveMessage({ live, compact }: { live: LiveTurn; compact: boolean }) {
  const text = useDeferredValue(live.text);
  return (
    <li
      className="flex flex-col items-start"
      data-testid="chat-live"
      data-state={live.done ? 'done' : 'streaming'}
      aria-busy={!live.done}
    >
      <div className="flex w-full gap-3">
        {!compact ? (
          <span
            className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-ai-soft"
            aria-hidden
          >
            <Sparkles className={cn('size-3.5 text-ai', !live.done && 'animate-pulse')} />
          </span>
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          {text.trim() ? (
            <div
              className="text-[14px] leading-relaxed text-foreground/95 [overflow-wrap:anywhere]"
              data-testid="chat-live-text"
            >
              <LiveMarkdown text={text} />
            </div>
          ) : null}
          {live.tool ? (
            <p
              className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
              data-testid="chat-live-tool"
            >
              <LoaderCircle className="size-3 shrink-0 animate-spin text-ai" aria-hidden />
              <span className="truncate">Using {live.tool}…</span>
            </p>
          ) : null}
        </div>
      </div>
    </li>
  );
}

function UserBubble({ text }: { text: string }) {
  return (
    <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-surface-3 px-3.5 py-2 text-[14px] leading-relaxed text-foreground">
      {text}
    </div>
  );
}

function AssistantMessage({
  m,
  h,
  onUndo,
  compact,
}: {
  m: ChatMessageOut;
  h: CardHandlers;
  onUndo: () => void;
  compact: boolean;
}) {
  return (
    <div className="flex w-full gap-3">
      {!compact ? (
        <span
          className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-ai-soft"
          aria-hidden
        >
          <Sparkles className="size-3.5 text-ai" />
        </span>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        {m.text && m.text !== '…' ? (
          <div className="text-[14px] leading-relaxed text-foreground/95">
            <Markdown text={m.text} />
          </div>
        ) : null}
        <ChatCards cards={m.cards} h={h} />
        <div className="flex items-center gap-2 text-[11px] text-faint-foreground">
          {m.route === 'local' ? (
            <span
              className="inline-flex items-center gap-1"
              data-testid="chat-local-badge"
              title="Handled on this Mac without AI"
            >
              <WifiOff className="size-3" /> local
            </span>
          ) : null}
          {m.undoToken ? (
            m.undone ? (
              <span data-testid="chat-undo" data-state="undone" className="line-through">
                Undone
              </span>
            ) : (
              <button
                type="button"
                data-testid="chat-undo"
                data-state="ready"
                onClick={onUndo}
                className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-muted-foreground hover:bg-surface-2 hover:text-foreground"
              >
                <Undo2 className="size-3" /> Undo
              </button>
            )
          ) : null}
        </div>
      </div>
    </div>
  );
}

/**
 * The conversation shared by Home and the ⌘J panel: messages with live cards, empty state, composer.
 * `variant="panel"` is the compact side-panel layout.
 */
export function ChatView({
  variant = 'home',
  active = true,
  empty,
}: {
  variant?: 'home' | 'panel';
  /** false when another chat view is mounted and owns the effects (Home + panel open together) */
  active?: boolean;
  /** custom empty state above the suggestions (Home greeting) */
  empty?: React.ReactNode;
}) {
  const chat = useChat();
  useChatEffects(chat.send, active);
  const threadId = useChatUi((s) => s.activeThreadId);
  const pending = useChatUi((s) => s.pending);
  const busy = useChatUi((s) => s.busy);
  const live = useChatUi((s) => s.live);
  const q = useChatThread(threadId);
  const compact = variant === 'panel';
  const end = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (q.error?.code === 'not_found') useChatUi.getState().setThread(null);
  }, [q.error]);

  const messages = threadId ? (q.data?.messages ?? []) : [];
  // the optimistic user line disappears once the thread holds it
  const showPending = !!pending && !(messages.at(-1)?.role === 'user' && messages.at(-1)?.text === pending);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end', behavior: 'smooth' });
  }, [messages.length, busy, pending]);

  // the streamed reply: dedupe with the persisted message (same turn) as soon as the thread holds it
  const replaced = !!live?.assistantMessageId && messages.some((m) => m.id === live.assistantMessageId);
  useEffect(() => {
    if (replaced) useChatUi.getState().setLive((l) => (l?.assistantMessageId ? null : l));
  }, [replaced]);
  const showLive = !!live && !replaced && (!!live.text.trim() || !!live.tool);
  // follow the growing text, unless the user scrolled up to read
  const liveSize = showLive ? live.text.length + (live.tool ?? '').length : 0;
  useEffect(() => {
    const el = scroller.current;
    if (!liveSize || !el) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTop = el.scrollHeight;
  }, [liveSize]);

  const h = (m: ChatMessageOut): CardHandlers => ({
    open: chat.openPath,
    apply: (c) => void chat.cardAction(m.id, c, 'apply'),
    discard: (c) => void chat.cardAction(m.id, c, 'discard'),
    undo: (c) => void chat.cardAction(m.id, c, 'undo'),
    compact,
  });

  const isEmpty = !messages.length && !showPending && !showLive;

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="chat-view" data-variant={variant}>
      <div
        ref={scroller}
        className={cn('min-h-0 flex-1 overflow-y-auto', compact ? 'px-3 py-4' : 'px-4 py-4 sm:px-6 sm:py-6')}
        role="log"
        aria-live="polite"
        aria-busy={showLive && !live.done}
      >
        <div className={cn('mx-auto flex w-full flex-col', compact ? '' : 'max-w-[760px]')}>
          {isEmpty ? (
            <div
              className={cn(
                'flex flex-col',
                compact ? 'items-center gap-3 pt-10 text-center' : 'gap-5 pt-2 sm:gap-6 sm:pt-4',
              )}
              data-testid="chat-empty"
            >
              {empty ?? (
                <p className="max-w-60 text-sm text-muted-foreground">
                  Ask about your time, or tell me what to change.
                </p>
              )}
              <div className={cn('flex flex-wrap gap-2', compact && 'justify-center')}>
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    data-testid="chat-suggestion"
                    onClick={() => void chat.send(s)}
                    className={cn(
                      'rounded-full border border-border bg-surface px-3 py-1.5 text-[13px] text-muted-foreground shadow-card outline-none transition-colors hover:border-ai/40 hover:bg-ai-soft hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
                      compact && 'text-xs',
                    )}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <ol className="flex flex-col gap-5">
              {messages.map((m) => (
                <li
                  key={m.id}
                  data-testid="ai-message"
                  data-role={m.role}
                  data-id={m.id}
                  className={cn('flex flex-col', m.role === 'user' ? 'items-end' : 'items-start')}
                >
                  {m.role === 'user' ? (
                    <UserBubble text={m.text} />
                  ) : (
                    <AssistantMessage
                      m={m}
                      h={h(m)}
                      compact={compact}
                      onUndo={() => void chat.cardAction(m.id, null, 'undo')}
                    />
                  )}
                </li>
              ))}
              {showPending ? (
                <li
                  className="flex flex-col items-end"
                  data-testid="ai-message"
                  data-role="user"
                  data-pending="true"
                >
                  <UserBubble text={pending!} />
                </li>
              ) : null}
              {showLive ? <LiveMessage live={live} compact={compact} /> : busy ? <Thinking /> : null}
            </ol>
          )}
          <div ref={end} />
        </div>
      </div>
      <div className={cn('shrink-0', compact ? 'border-t border-border p-3' : 'px-3 pb-3 sm:px-6 sm:pb-5')}>
        <div className={cn('mx-auto w-full', compact ? '' : 'max-w-[760px]')}>
          <Composer
            onSend={(t) => void chat.send(t)}
            onAttach={(f) => void chat.attach(f)}
            compact={compact}
            autoFocus={!compact}
          />
        </div>
      </div>
    </div>
  );
}
