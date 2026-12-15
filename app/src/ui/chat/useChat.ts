import { useCallback, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ChatCard, ChatUiAction } from '@shared/chat';
import { toast } from '../components/toast';
import { refreshAiUsage } from '../hooks/ai';
import { onEvent, run, type AniError } from '../lib/ani';
import { isWeb } from '../lib/webBridge';
import { useTimelineStore } from '../pages/Timeline/store';
import { openPath } from './openPath';
import { useChatUi } from './store';
import { newLiveTurn, newStreamId, reduceLiveTurn } from './stream';

const errText = (e: unknown) => (e as AniError)?.message ?? 'Something went wrong.';

/** How long a finished live reply may wait for the thread to show the persisted message before it is dropped. */
const LIVE_GRACE_MS = 4000;

/** Composer 🎙: the main process records (hidden recorder) and sends back the transcript (`chat:voice`). */
export async function toggleVoice(): Promise<void> {
  try {
    const r = await run('start_voice_capture', { purpose: 'chat' });
    if (r.action === 'error' && r.message) toast(r.message, 'error');
  } catch (e) {
    toast(errText(e), 'error');
  }
}

/** Shared chat actions for Home and the ⌘J panel (one thread, DECISIONS §24). */
export function useChat() {
  const navigate = useNavigate();
  const ui = useChatUi();

  const perform = useCallback(
    (actions: ChatUiAction[]) => {
      for (const a of actions) {
        if (a.type === 'navigate') openPath(navigate, a.path);
        // web version: the Mac did not record or open a window (web context), the browser does it here
        else if (a.type === 'voice' && isWeb()) void toggleVoice();
        else if (a.type === 'voice') useChatUi.getState().setRecording(true);
        else if (a.type === 'quick_checkin' && isWeb()) void run('open_quick_checkin', {});
      }
    },
    [navigate],
  );

  const send = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      const s = useChatUi.getState();
      if (!text || s.busy) return;
      s.setBusy(true);
      s.setPending(text);
      s.setLastSent(text);
      s.setDraft('');
      // the AI reply streams in as chat:stream events tagged with this id (useChatEffects); without them the
      // reply simply appears when the command resolves, as before
      const streamId = newStreamId();
      s.setLive(() => newLiveTurn(streamId));
      try {
        const out = await run('chat_send', { threadId: s.activeThreadId, text, streamId });
        // keep the streamed text until the thread shows the persisted message (ChatView drops it then)
        useChatUi
          .getState()
          .setLive((l) =>
            l?.id === streamId
              ? { ...l, done: true, tool: null, assistantMessageId: out.assistantMessageId }
              : l,
          );
        setTimeout(() => useChatUi.getState().setLive((l) => (l?.id === streamId ? null : l)), LIVE_GRACE_MS);
        if (out.threadId !== useChatUi.getState().activeThreadId)
          useChatUi.getState().setThread(out.threadId);
        perform(out.uiActions);
      } catch (e) {
        useChatUi.getState().setLive((l) => (l?.id === streamId ? null : l));
        const err = e as AniError;
        if (err.code === 'not_found') useChatUi.getState().setThread(null);
        toast(errText(e), 'error');
        useChatUi.getState().setDraft(text);
      } finally {
        useChatUi.getState().setPending(null);
        useChatUi.getState().setBusy(false);
        refreshAiUsage();
      }
    },
    [perform],
  );

  const attach = useCallback(async (files: File[]) => {
    for (const file of files) {
      const s = useChatUi.getState();
      s.setBusy(true);
      s.setPending(`📎 ${file.name}`);
      try {
        const data = new Uint8Array(await file.arrayBuffer());
        const out = await run('chat_attach', {
          threadId: s.activeThreadId,
          data,
          originalName: file.name,
          ...(file.type ? { mime: file.type } : {}),
        });
        useChatUi.getState().setThread(out.threadId);
      } catch (e) {
        toast(errText(e), 'error');
      } finally {
        useChatUi.getState().setPending(null);
        useChatUi.getState().setBusy(false);
      }
    }
  }, []);

  const cardAction = useCallback(
    async (messageId: string, card: ChatCard | null, action: 'apply' | 'discard' | 'undo') => {
      try {
        const r = await run('chat_card_action', {
          messageId,
          action,
          ...(card ? { cardId: card.id } : {}),
        });
        if (card?.kind === 'plan' && action !== 'undo') useTimelineStore.getState().setProposal(null);
        toast(r.status === 'applied' ? 'Applied' : r.status === 'undone' ? 'Undone' : 'Discarded', 'success');
      } catch (e) {
        toast(errText(e), 'error');
      }
    },
    [],
  );

  const newChat = useCallback(() => {
    useChatUi.getState().setLive(() => null);
    useChatUi.getState().setThread(null);
    useChatUi.getState().setDraft('');
  }, []);

  return { ...ui, send, attach, cardAction, newChat, openPath: (p: string) => openPath(navigate, p) };
}

/**
 * Mount once per chat view: voice transcripts become messages, the AI reply streams into `live`, and a queued
 * ⌘K "Ask AI" text is sent.
 * `active` lets the ⌘J panel stand down while Home is showing the same conversation.
 */
export function useChatEffects(send: (t: string) => Promise<void>, active = true) {
  const queued = useChatUi((s) => s.queued);
  const busy = useChatUi((s) => s.busy);
  useEffect(() => {
    if (!active) return;
    const offState = onEvent('capture:voice', (v) =>
      useChatUi.getState().setRecording(v.state === 'recording'),
    );
    const offStream = onEvent('chat:stream', (e) =>
      useChatUi.getState().setLive((l) => (l ? reduceLiveTurn(l, e) : l)),
    );
    const offText = onEvent('chat:voice', (v) => {
      useChatUi.getState().setRecording(false);
      if (v.text) void send(v.text);
      else if (v.error)
        toast(
          v.error.code === 'needs_key' ? 'Voice needs an OpenAI key (Settings → AI).' : v.error.message,
          'error',
        );
    });
    return () => {
      offState();
      offStream();
      offText();
    };
  }, [send, active]);
  useEffect(() => {
    if (!active || !queued || busy) return;
    useChatUi.getState().queue(null);
    void send(queued);
  }, [queued, busy, send, active]);
}
