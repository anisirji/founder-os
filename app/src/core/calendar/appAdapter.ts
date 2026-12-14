/**
 * Thin adapter between the Google Calendar module (this folder, moved unchanged from worktree/gcal) and
 * the app's platform secrets and preferences.
 *
 * Bridged here: the module's default refresh-token key `google.refreshToken` vs the app's secret naming
 * (`google.refresh_token`, CONVENTIONS §7), the OAuth client (ID from settings + secret from safeStorage),
 * the clock and `work.timezone`. Still to be written by the calendar domain: `BlockRepository` and
 * `CalendarLinksRepository` as commands run with actor `system`, the publish selection
 * (`plan_blocks.publish_to_google`), `openExternal` (electron `shell`) and the scheduler service.
 *
 *   const gcal = await createGoogleCalendar({
 *     ...calendarDepsFromApp({ db, getClientId: () => getPreference(db, 'google.client_id') }),
 *     openExternal, blocks, links, logger,
 *   });
 */
import type { Db } from '../db/client';
import { getPlatform } from '../platform';
import { getPreference } from '../preferences/read';
import type { CreateGoogleCalendarParams } from './service';
import type { MaybePromise, SecretStore } from './types';

export const GOOGLE_SECRET_NAMES = {
  clientSecret: 'google.client_secret',
  refreshToken: 'google.refresh_token',
} as const;

/** The app's safeStorage secrets as the module's `SecretStore`. */
export function calendarSecretStore(): SecretStore {
  const s = () => getPlatform().secrets;
  return {
    get: (k) => s().get(k),
    set: (k, v) => s().set(k, v),
    delete: (k) => s().delete(k),
  };
}

export function calendarDepsFromApp(o: {
  db: Db;
  /** OAuth Desktop client ID (DECISIONS §7: a setting; the secret lives in safeStorage). */
  getClientId: () => MaybePromise<string | null | undefined>;
  now?: () => Date;
}): Pick<
  CreateGoogleCalendarParams,
  'secrets' | 'getClientCredentials' | 'clock' | 'getTimeZone' | 'options'
> {
  return {
    secrets: calendarSecretStore(),
    async getClientCredentials() {
      const clientId = await o.getClientId();
      const clientSecret = getPlatform().secrets.get(GOOGLE_SECRET_NAMES.clientSecret);
      return clientId && clientSecret ? { clientId, clientSecret } : null;
    },
    clock: { now: o.now ?? (() => new Date()) },
    getTimeZone: () => getPreference(o.db, 'work.timezone'),
    // DECISIONS §23: all-day events are skipped by default (a setting may switch to 'block' later).
    options: { allDay: 'skip', secretKeys: { refreshToken: GOOGLE_SECRET_NAMES.refreshToken } },
  };
}
