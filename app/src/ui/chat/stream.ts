import type { ChatStreamPayload } from '@shared/chat';

/**
 * The AI reply being streamed for the message this window sent (`chat:stream`, DECISIONS §24). It is shown below the
 * thread until the persisted assistant message (same turn, `assistantMessageId`) is in the thread, then dropped.
 */
export interface LiveTurn {
  id: string;
  /** model step whose text is shown */
  step: number;
  text: string;
  /** a later step's text, shown once it has more than whitespace (the final message keeps the last step's text) */
  next: { step: number; text: string } | null;
  /** "create task" while the model calls a tool, until text arrives again */
  tool: string | null;
  done: boolean;
  /** set when chat_send resolved: the persisted message that replaces this one */
  assistantMessageId: string | null;
}

export const newLiveTurn = (id: string): LiveTurn => ({
  id,
  step: 0,
  text: '',
  next: null,
  tool: null,
  done: false,
  assistantMessageId: null,
});

/** Applies one event of this turn's stream (others are ignored). */
export function reduceLiveTurn(t: LiveTurn, e: ChatStreamPayload): LiveTurn {
  if (e.streamId !== t.id || t.done) return t;
  switch (e.type) {
    case 'start':
      return t;
    case 'end':
      return { ...t, done: true, tool: null };
    case 'tool':
      return { ...t, tool: e.label };
    case 'text': {
      if (e.step === t.step || (!t.text.trim() && !t.next))
        return { ...t, step: e.step, text: e.step === t.step ? t.text + e.text : e.text, tool: null };
      if (e.step < t.step) return t;
      const next = t.next && t.next.step === e.step ? t.next.text + e.text : e.text;
      return next.trim()
        ? { ...t, step: e.step, text: next, next: null, tool: null }
        : { ...t, next: { step: e.step, text: next } };
    }
  }
}

/** A short random id for chat_send's `streamId`. */
export function newStreamId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  return `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}
