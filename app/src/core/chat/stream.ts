import type { ChatStreamPayload } from '@shared/chat';
import type { ChatStreamEvent } from '../ai/types';

/** Minimum gap between two `text` events of one turn (≈16 events/s, light enough for SSE over the tunnel). */
export const STREAM_INTERVAL_MS = 60;

export interface ChatStream {
  start(): void;
  /** Provider progress (ChatRequest.onStream). */
  push(e: ChatStreamEvent): void;
  /** Flushes buffered text and closes the stream; later calls are ignored. */
  end(): void;
}

/** "create_task" → "create task" (the renderer shows "Using create task…"). */
export function toolLabel(name: string): string {
  return name.replace(/_/g, ' ');
}

/** A payload without its envelope (distributes over the union). */
type Body<P = ChatStreamPayload> = P extends unknown ? Omit<P, 'streamId' | 'threadId' | 'seq'> : never;

/**
 * Turns provider stream events into `chat:stream` payloads for one turn. Text deltas are coalesced: the first one
 * goes out at once, later ones at most every `intervalMs`; a step change, a tool call or the end flushes first, so
 * the order of text and tools is kept.
 */
export function createChatStream(o: {
  streamId: string;
  threadId: string;
  emit: (p: ChatStreamPayload) => void;
  intervalMs?: number;
}): ChatStream {
  const interval = o.intervalMs ?? STREAM_INTERVAL_MS;
  let seq = 0;
  let buf = '';
  let bufStep = 0;
  let lastFlush = -Infinity;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let open = false;
  let closed = false;

  const send = (body: Body) => {
    try {
      o.emit({ streamId: o.streamId, threadId: o.threadId, seq: seq++, ...body } as ChatStreamPayload);
    } catch {
      /* display-only: a failing listener never breaks the turn */
    }
  };
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!buf) return;
    send({ type: 'text', step: bufStep, text: buf });
    buf = '';
    lastFlush = Date.now();
  };

  return {
    start() {
      if (open || closed) return;
      open = true;
      send({ type: 'start' });
    },
    push(e) {
      if (!open || closed) return;
      if (e.type === 'tool') {
        flush();
        send({ type: 'tool', step: e.step, name: e.name, label: toolLabel(e.name) });
        return;
      }
      if (!e.text) return;
      if (buf && bufStep !== e.step) flush();
      buf += e.text;
      bufStep = e.step;
      const wait = lastFlush + interval - Date.now();
      if (wait <= 0) flush();
      else timer ??= setTimeout(flush, wait);
    },
    end() {
      if (!open || closed) return;
      flush();
      closed = true;
      send({ type: 'end' });
    },
  };
}
