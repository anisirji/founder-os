import { describe, expect, it } from 'vitest';
import { calendarDepsFromApp, GOOGLE_SECRET_NAMES } from '@core/calendar/appAdapter';
import { createTestEnv } from '../../helpers/db';

describe('calendar app adapter', () => {
  it('reads the OAuth client from settings + secrets and uses the app secret names', async () => {
    const env = createTestEnv();
    let clientId: string | null = null;
    const deps = calendarDepsFromApp({ db: env.db, getClientId: () => clientId });
    expect(await deps.getClientCredentials()).toBeNull();
    clientId = 'cid.apps.googleusercontent.com';
    expect(await deps.getClientCredentials()).toBeNull();
    env.platform.secrets.set(GOOGLE_SECRET_NAMES.clientSecret, 'shh');
    expect(await deps.getClientCredentials()).toEqual({ clientId, clientSecret: 'shh' });
    expect(deps.getTimeZone()).toBe('Asia/Kolkata');
    expect(deps.options?.secretKeys?.refreshToken).toBe('google.refresh_token');
    await deps.secrets.set('google.refresh_token', 'rt');
    expect(env.platform.secrets.get('google.refresh_token')).toBe('rt');
    env.close();
  });
});
