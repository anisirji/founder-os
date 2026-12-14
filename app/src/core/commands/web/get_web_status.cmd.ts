import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import type { WebStatus } from '../../web/controller';
import { webController } from './_web';

/** Settings → Web access: public URL, local listener, Cloudflare Access state, pairing, passkeys and sessions. */
const command = defineCommand({
  name: 'get_web_status',
  description: 'Status of the web version: URL, Cloudflare Access, passkeys and signed-in browsers.',
  input: z.object({}),
  output: z.custom<WebStatus>((v) => !!v && typeof v === 'object'),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run() {
    return webController().status();
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_web_status: typeof command;
  }
}
