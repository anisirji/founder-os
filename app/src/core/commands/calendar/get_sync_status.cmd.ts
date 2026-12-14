import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { getPlatform } from '../../platform';
import { getPreference } from '../../preferences/read';
import { GOOGLE_SECRET_NAMES } from '../../calendar/appAdapter';
import { getCalendarIntegration, stateFor } from '../../calendar/integration';

/** Google Calendar sync chip for the Timeline header: "Synced 2m ago" / "Offline" / "Error — Reconnect". */
const command = defineCommand({
  name: 'get_sync_status',
  description: 'Google Calendar sync status (for the Timeline chip).',
  input: z.object({}),
  output: z.object({
    state: z.enum(['synced', 'offline', 'error', 'disconnected', 'never', 'not_configured']),
    label: z.string(),
    tone: z.enum(['ok', 'muted', 'warn', 'error']),
    action: z.enum(['reconnect', 'retry', 'connect']).nullable(),
    syncing: z.boolean(),
    last_synced_at: z.string().nullable(),
    message: z.string().nullable(),
    configured: z.boolean(),
  }),
  mutates: false,
  exposeToAi: true,
  run(ctx) {
    const integration = getCalendarIntegration();
    if (integration) return integration.state();
    const configured =
      !!getPreference(ctx.db, 'google.client_id') &&
      getPlatform().secrets.has(GOOGLE_SECRET_NAMES.clientSecret);
    return stateFor(null, configured, ctx.now);
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_sync_status: typeof command;
  }
}
