import { z } from 'zod';
import { bytes } from '../../bus/zod';
import { defineCommand } from '../../bus/types';
import { getAi } from '../../ai/runtime';
import { aiCommandCall } from '../ai/shared';

declare module '@shared/events' {
  interface AniEvents {
    /** Composer 🎙 (start_voice_capture purpose 'chat'): the recording's transcript, or why there is none. */
    'chat:voice': { text: string | null; error: { code: string; message: string } | null };
  }
}

/** Transcribe a short recording for the chat composer (manual request; transcription always uses OpenAI). */
const command = defineCommand({
  name: 'transcribe_audio',
  description: 'Transcribe a voice recording to text for the chat composer.',
  input: z.object({
    data: bytes(),
    mime: z.string().max(100).default('audio/webm'),
    durationMs: z.number().optional(),
  }),
  output: z.object({ text: z.string() }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  async run(_ctx, input) {
    const ai = getAi();
    const r = await aiCommandCall(() =>
      ai.service.transcribe(
        {
          source: input.data,
          mime: input.mime,
          ...(input.durationMs ? { durationSec: input.durationMs / 1000 } : {}),
        },
        'manual',
      ),
    );
    return { text: r.text.trim() };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    transcribe_audio: typeof command;
  }
}
