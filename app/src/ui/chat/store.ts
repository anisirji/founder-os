import { create } from 'zustand';
import type { LiveTurn } from './stream';

const KEY = 'anios.chat.activeThread';
const read = (): string | null => {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
};
const save = (id: string | null) => {
  try {
    if (id) window.localStorage.setItem(KEY, id);
    else window.localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable: the active thread just is not remembered */
  }
};

/**
 * UI state of the one conversation shared by Home and the ⌘J panel (DECISIONS §24). Messages themselves live
 * in the DB (`chat_get_thread`); this holds the active thread, the in-flight message and the composer draft.
 */
interface ChatUiState {
  activeThreadId: string | null;
  /** text being sent (shown optimistically until the thread refetches) */
  pending: string | null;
  busy: boolean;
  draft: string;
  /** last message the user sent (↑ in an empty composer edits it) */
  lastSent: string | null;
  /** queued from elsewhere (⌘K "Ask AI: …"), sent by whichever chat view is mounted */
  queued: string | null;
  recording: boolean;
  /** the AI reply streaming in for the in-flight message (null when none or the event stream is unavailable) */
  live: LiveTurn | null;
  setThread(id: string | null): void;
  setPending(text: string | null): void;
  setBusy(b: boolean): void;
  setDraft(d: string): void;
  setLastSent(t: string | null): void;
  queue(t: string | null): void;
  setRecording(r: boolean): void;
  setLive(fn: (l: LiveTurn | null) => LiveTurn | null): void;
}

export const useChatUi = create<ChatUiState>((set) => ({
  activeThreadId: typeof window === 'undefined' ? null : read(),
  pending: null,
  busy: false,
  draft: '',
  lastSent: null,
  queued: null,
  recording: false,
  live: null,
  setThread: (activeThreadId) => {
    save(activeThreadId);
    set({ activeThreadId });
  },
  setPending: (pending) => set({ pending }),
  setBusy: (busy) => set({ busy }),
  setDraft: (draft) => set({ draft }),
  setLastSent: (lastSent) => set({ lastSent }),
  queue: (queued) => set({ queued }),
  setRecording: (recording) => set({ recording }),
  setLive: (fn) => set((s) => ({ live: fn(s.live) })),
}));
