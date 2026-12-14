import { useEffect, useRef, useState } from 'react';
import { Inbox } from 'lucide-react';
import { run, type AniError } from '../../lib/ani';

/**
 * ⌥⇧Space quick text capture popup (560×132, frameless, opened by the hotkeys service). One autofocused
 * textarea: ↩ saves to the Inbox (capture_text, source quick_capture) and hides the popup, ⇧↩ adds a new
 * line, Esc hides it. The window is reused, so it clears itself every time it gets focus.
 */
export default function QuickCapture() {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    // transparent window with vibrancy: let the native material show through
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    const reset = () => {
      setText('');
      setError(null);
      area.current?.focus();
    };
    window.addEventListener('focus', reset);
    reset();
    return () => window.removeEventListener('focus', reset);
  }, []);

  const hide = () => void run('hide_quick_capture', {}).catch(() => window.close());

  const save = async () => {
    const t = text.trim();
    if (!t || saving) return;
    setSaving(true);
    try {
      await run('capture_text', { text: t, source: 'quick_capture' });
      setText('');
      hide();
    } catch (e) {
      setError((e as AniError).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      data-testid="quick-capture"
      className="drag-region flex h-full flex-col gap-1.5 rounded-xl border border-border bg-popover/90 p-3 text-popover-foreground"
    >
      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <Inbox className="size-3.5" aria-hidden /> Capture to Inbox
        <span className="ml-auto">↩ save · ⇧↩ new line · Esc close</span>
      </div>
      <textarea
        ref={area}
        data-testid="quick-capture-input"
        autoFocus
        rows={3}
        value={text}
        placeholder="What's on your mind?"
        aria-label="Capture to Inbox"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            hide();
          } else if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            void save();
          }
        }}
        className="no-drag w-full flex-1 resize-none bg-transparent text-[15px] leading-relaxed outline-none placeholder:text-faint-foreground"
      />
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
