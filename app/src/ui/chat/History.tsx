import { useEffect, useRef, useState } from 'react';
import { History as HistoryIcon, MessageSquarePlus, Pencil, Search, Trash2 } from 'lucide-react';
import { Button } from '../components/ui/button';
import { toast } from '../components/toast';
import { useChatThreads } from '../hooks/chat';
import { run, type AniError } from '../lib/ani';
import { cn } from '../lib/utils';
import { useChatUi } from './store';

function when(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString())
    return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** "New chat" + the history list (search, rename, delete). Home and the panel share the active thread. */
export function ChatHistory({ align = 'right' }: { align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const active = useChatUi((s) => s.activeThreadId);
  const threads = useChatThreads(query.trim() || undefined);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const fail = (e: unknown) => toast((e as AniError).message, 'error');
  const rename = async (id: string) => {
    if (title.trim())
      await run('chat_thread_action', { action: 'rename', id, title: title.trim() }).catch(fail);
    setEditing(null);
  };
  const remove = async (id: string) => {
    await run('chat_thread_action', { action: 'delete', id }).catch(fail);
    if (useChatUi.getState().activeThreadId === id) useChatUi.getState().setThread(null);
  };

  return (
    <div className="relative flex items-center gap-1" ref={box}>
      <Button
        size="sm"
        variant="ghost"
        data-testid="chat-new"
        onClick={() => {
          useChatUi.getState().setThread(null);
          setOpen(false);
        }}
        title="New chat"
        className="max-sm:w-9 max-sm:px-0"
      >
        <MessageSquarePlus /> <span className="max-sm:sr-only">New chat</span>
      </Button>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label="Chat history"
        aria-expanded={open}
        data-testid="chat-history-toggle"
        onClick={() => setOpen((v) => !v)}
      >
        <HistoryIcon />
      </Button>
      {open ? (
        <div
          data-testid="chat-history"
          className={cn(
            'absolute top-full z-40 mt-1.5 flex max-h-[min(420px,70dvh)] w-80 max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-pop',
            align === 'right' ? 'right-0' : 'left-0',
          )}
        >
          <label className="flex items-center gap-2 border-b border-border px-3 py-2">
            <Search className="size-3.5 text-faint-foreground" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search chats"
              className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint-foreground pointer-coarse:text-base"
            />
          </label>
          <ul className="min-h-0 flex-1 overflow-y-auto py-1">
            {(threads.data ?? []).length === 0 ? (
              <li className="px-3 py-6 text-center text-xs text-muted-foreground">
                {query ? 'No chats match.' : 'No chats yet.'}
              </li>
            ) : null}
            {(threads.data ?? []).map((t) => (
              <li
                key={t.id}
                data-testid="chat-history-item"
                className={cn('group flex items-center gap-1 px-1.5', t.id === active && 'bg-surface-2')}
              >
                {editing === t.id ? (
                  <input
                    autoFocus
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    onBlur={() => void rename(t.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void rename(t.id);
                      if (e.key === 'Escape') setEditing(null);
                    }}
                    className="m-1 min-w-0 flex-1 rounded border border-input bg-surface-2 px-2 py-1 text-sm outline-none pointer-coarse:text-base"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      useChatUi.getState().setThread(t.id);
                      setOpen(false);
                    }}
                    className="flex min-w-0 flex-1 flex-col items-start rounded-md px-2 py-1.5 text-left hover:bg-surface-2"
                  >
                    <span className="flex w-full items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{t.title}</span>
                      <span className="shrink-0 text-[11px] text-faint-foreground">
                        {when(t.lastMessageAt)}
                      </span>
                    </span>
                    {t.preview ? (
                      <span className="w-full truncate text-xs text-muted-foreground">{t.preview}</span>
                    ) : null}
                  </button>
                )}
                <span className="flex opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label="Rename chat"
                    onClick={() => {
                      setEditing(t.id);
                      setTitle(t.title);
                    }}
                  >
                    <Pencil />
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label="Delete chat"
                    onClick={() => void remove(t.id)}
                  >
                    <Trash2 />
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
