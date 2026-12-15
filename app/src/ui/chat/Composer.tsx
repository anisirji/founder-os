import { useEffect, useRef } from 'react';
import { ArrowUp, Mic, Paperclip, Square } from 'lucide-react';
import { Button } from '../components/ui/button';
import { cn } from '../lib/utils';
import { toggleVoice } from './useChat';
import { useChatUi } from './store';

/**
 * Composer: ⏎ send · Shift+⏎ newline · ↑ in an empty box edits the last message · 🎙 voice · 📎 attach.
 * Test ids keep the AI panel's names (`ai-input`, `ai-send`).
 */
export function Composer({
  onSend,
  onAttach,
  compact = false,
  autoFocus = false,
  placeholder = 'Ask anything, or tell me what to change…',
}: {
  onSend: (text: string) => void;
  onAttach: (files: File[]) => void;
  compact?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
}) {
  const draft = useChatUi((s) => s.draft);
  const setDraft = useChatUi((s) => s.setDraft);
  const busy = useChatUi((s) => s.busy);
  const recording = useChatUi((s) => s.recording);
  const ref = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);

  // grow with the text (max ~8 lines)
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [draft]);
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  const send = () => {
    const v = draft.trim();
    if (!v || busy) return;
    onSend(v);
  };

  return (
    <form
      className={cn(
        'group relative flex flex-col rounded-2xl border border-border-strong/60 bg-surface shadow-card transition-colors focus-within:border-ai/50 focus-within:shadow-[0_0_0_4px_var(--ai-soft)]',
        recording && 'border-danger/50',
      )}
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <textarea
        ref={ref}
        data-testid="ai-input"
        value={draft}
        rows={compact ? 2 : 1}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          } else if (e.key === 'ArrowUp' && !draft) {
            const last = useChatUi.getState().lastSent;
            if (last) {
              e.preventDefault();
              setDraft(last);
            }
          }
        }}
        placeholder={recording ? 'Listening… press ■ to stop' : placeholder}
        aria-label="Message the assistant"
        className={cn(
          'block w-full resize-none bg-transparent px-4 pt-3 text-[14.5px] leading-relaxed outline-none placeholder:text-faint-foreground',
          compact ? 'min-h-[52px] text-sm' : 'min-h-[48px]',
          'pointer-coarse:text-base',
        )}
      />
      <div className="flex items-center gap-1 px-2 pb-2">
        <input
          ref={file}
          type="file"
          multiple
          hidden
          data-testid="chat-attach-input"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            if (files.length) onAttach(files);
          }}
        />
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label="Attach a file"
          title="Attach (saved to the Inbox and processed)"
          data-testid="chat-attach"
          onClick={() => file.current?.click()}
        >
          <Paperclip />
        </Button>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={recording ? 'Stop recording' : 'Record a voice message'}
          aria-pressed={recording}
          data-testid="chat-voice"
          className={cn(recording && 'bg-danger/12 text-danger hover:bg-danger/20 hover:text-danger')}
          onClick={() => void toggleVoice()}
        >
          {recording ? <Square className="fill-current" /> : <Mic />}
        </Button>
        {recording ? (
          <span className="flex items-center gap-1.5 text-xs text-danger">
            <span className="size-1.5 animate-pulse rounded-full bg-danger" /> Recording
          </span>
        ) : (
          <span className="hidden text-[11px] text-faint-foreground sm:inline">
            ⏎ send · ⇧⏎ new line · ↑ edit last
          </span>
        )}
        <Button
          type="submit"
          size="icon-sm"
          className="ml-auto rounded-full"
          aria-label="Send"
          data-testid="ai-send"
          disabled={!draft.trim() || busy}
        >
          <ArrowUp />
        </Button>
      </div>
    </form>
  );
}
