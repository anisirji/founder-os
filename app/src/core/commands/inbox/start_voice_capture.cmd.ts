import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { webRequestContext } from '../../web/context';
import { requirePort } from './port';

/**
 * Tray "Quick voice dump" / ⌥⌘R: first call starts recording (hidden recorder window), the next call stops
 * and captures it into the Inbox (capture_audio, source hotkey_voice).
 * `{ purpose: 'checkin', checkinId }` (check-in mini window "Reply by voice"): the recording is transcribed
 * and interpreted instead (interpret_checkin); the result arrives as the `checkin:interpretation` event.
 */
const command = defineCommand({
  name: 'start_voice_capture',
  description:
    "Start or stop a voice recording. purpose 'chat' records a message for the Home chat composer (transcribed and sent when the user stops); 'inbox' (default) saves a voice dump to the Inbox.",
  input: z.object({
    purpose: z.enum(['inbox', 'checkin', 'chat']).default('inbox'),
    checkinId: z.string().optional(),
  }),
  output: z.object({
    action: z.enum(['started', 'saved', 'discarded', 'ignored', 'error']),
    itemId: z.string().nullable(),
    message: z.string().nullable(),
  }),
  mutates: false,
  exposeToAi: true,
  async run(_ctx, input) {
    if (input.purpose === 'checkin' && !input.checkinId)
      throw new CommandError('validation_error', 'A voice check-in reply needs the checkinId', 'checkinId');
    // From a web session (the AI's UI tool in a browser chat) never switch on the Mac's microphone: the browser
    // records instead (the chat's 'voice' UI action).
    if (webRequestContext())
      return { action: 'ignored' as const, itemId: null, message: 'Recording happens in the browser.' };
    const r = await requirePort().toggleVoice({
      purpose: input.purpose,
      ...(input.checkinId ? { checkinId: input.checkinId } : {}),
    });
    return {
      action: r.action,
      itemId: r.action === 'saved' ? r.result.itemId : null,
      message:
        r.action === 'error'
          ? r.message
          : r.action === 'discarded' || r.action === 'ignored'
            ? r.reason
            : null,
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    start_voice_capture: typeof command;
  }
}
