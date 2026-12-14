import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { errorMessage } from '../../calendar/errors';
import { getCalendarIntegration } from '../../calendar/integration';

/**
 * Settings → Google Calendar actions: connect (browser OAuth, loopback), disconnect (revokes), list calendars,
 * choose which to import, sync now. Needs the client ID (setting) and secret (safeStorage) first.
 */
const command = defineCommand({
  name: 'calendar_action',
  description: 'Google Calendar: connect, disconnect, list calendars, select calendars or sync now.',
  input: z.discriminatedUnion('action', [
    z.object({ action: z.literal('connect') }),
    z.object({ action: z.literal('disconnect') }),
    z.object({ action: z.literal('list_calendars') }),
    z.object({ action: z.literal('select'), calendarIds: z.array(z.string().min(1)).max(50) }),
    z.object({ action: z.literal('sync_now') }),
  ]),
  output: z.object({
    ok: z.literal(true),
    connected: z.boolean(),
    missing_scopes: z.array(z.string()).optional(),
    calendars: z
      .array(
        z.object({
          id: z.string(),
          summary: z.string(),
          primary: z.boolean(),
          selected: z.boolean(),
          isAppCalendar: z.boolean(),
          backgroundColor: z.string().nullable(),
        }),
      )
      .optional(),
  }),
  mutates: false,
  exposeToAi: false,
  async run(_ctx, input) {
    const integration = getCalendarIntegration();
    if (!integration) throw new CommandError('unavailable', 'Calendar sync is not running');
    const g = await integration.get();
    if (!g) throw new CommandError('not_configured', 'Add the Google client ID and secret first');
    try {
      switch (input.action) {
        case 'connect': {
          const r = await g.connect();
          await g.scheduler.syncNow();
          return { ok: true as const, connected: true, missing_scopes: r.missingScopes };
        }
        case 'disconnect':
          await g.disconnect();
          return { ok: true as const, connected: false };
        case 'list_calendars': {
          const cals = await g.listCalendars();
          return {
            ok: true as const,
            connected: true,
            calendars: cals.map((c) => ({
              id: c.id,
              summary: c.summary,
              primary: c.primary,
              selected: c.selected,
              isAppCalendar: c.isAppCalendar,
              backgroundColor: c.backgroundColor,
            })),
          };
        }
        case 'select':
          await g.setSelectedCalendars(input.calendarIds);
          await g.scheduler.syncNow();
          return { ok: true as const, connected: await g.isConnected() };
        case 'sync_now':
          await g.scheduler.syncNow();
          return { ok: true as const, connected: await g.isConnected() };
      }
    } catch (e) {
      if (e instanceof CommandError) throw e;
      throw new CommandError('calendar_error', errorMessage(e));
    }
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    calendar_action: typeof command;
  }
}
