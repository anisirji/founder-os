import { useState } from 'react';
import type { SectionMeta } from '../../../lib/collect';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Switch } from '../../../components/ui/switch';
import { toast } from '../../../components/toast';
import { useSyncStatus } from '../../../hooks/calendar';
import { usePreference, useSetPreference } from '../../../hooks/preferences';
import { useSecretStatus, useSetSecret } from '../../../hooks/secrets';
import { run } from '../../../lib/ani';
import { useCommandMutation } from '../../../lib/query';
import { SettingRow } from '../SettingRow';

export const section: SectionMeta = {
  id: 'google-calendar',
  title: 'Google Calendar',
  order: 500,
  group: 'calendar',
};

type Cal = { id: string; summary: string; primary: boolean; selected: boolean; isAppCalendar: boolean };

/** OAuth Desktop client (ID setting + secret in safeStorage), connect/disconnect, calendars to import, all-day. */
export default function GoogleCalendarSection() {
  const clientId = usePreference('google.client_id') ?? '';
  const allDay = usePreference('google.all_day') ?? 'skip';
  const setPref = useSetPreference();
  const secret = useSecretStatus(['google.client_secret', 'google.refresh_token']);
  const setSecret = useSetSecret();
  const status = useSyncStatus().data;
  const action = useCommandMutation('calendar_action');
  const [idDraft, setIdDraft] = useState<string | null>(null);
  const [secretDraft, setSecretDraft] = useState('');
  const [cals, setCals] = useState<Cal[] | null>(null);

  // "Needs re-entry": stored before the app was renamed, under the old Keychain item; it no longer decrypts.
  const secretReentry = !!secret.data?.needs_reentry?.['google.client_secret'];
  const tokenReentry = !!secret.data?.needs_reentry?.['google.refresh_token'];
  const hasSecret = !!secret.data?.secrets['google.client_secret'] && !secretReentry;
  const connected = !!secret.data?.secrets['google.refresh_token'] && !tokenReentry;
  const fail = (e: Error) => toast(e.message, 'error');

  const loadCalendars = () =>
    action.mutate(
      { action: 'list_calendars' },
      { onSuccess: (r) => setCals(r.calendars ?? []), onError: fail },
    );

  return (
    <div className="flex flex-col gap-2" data-testid="settings-section-calendar">
      <SettingRow
        label="Client ID"
        hint="From your Google Cloud OAuth client of type Desktop (docs/GOOGLE_SETUP.md)."
        control="full"
      >
        <Input
          className="h-10 w-full @lg:h-9 @lg:w-80"
          data-testid="settings-google-client-id"
          placeholder="….apps.googleusercontent.com"
          value={idDraft ?? clientId}
          onChange={(e) => setIdDraft(e.target.value)}
          onBlur={() => {
            if (idDraft == null || idDraft.trim() === clientId) return setIdDraft(null);
            setPref.mutate(
              { key: 'google.client_id', value: idDraft.trim() },
              { onSettled: () => setIdDraft(null) },
            );
          }}
        />
      </SettingRow>
      <SettingRow
        label="Client secret"
        hint={
          secretReentry
            ? 'Needs re-entry: saved before the rename and no longer readable. Paste it again.'
            : hasSecret
              ? 'Stored in the macOS Keychain.'
              : 'Kept in the macOS Keychain, never shown again.'
        }
        control="full"
      >
        <div className="flex gap-2">
          <Input
            type="password"
            className="h-10 min-w-0 flex-1 @lg:h-9 @lg:w-56 @lg:flex-none"
            data-testid="settings-google-client-secret"
            data-has-secret={hasSecret ? 'true' : 'false'}
            data-needs-reentry={secretReentry ? 'true' : 'false'}
            placeholder={secretReentry ? 'Needs re-entry' : hasSecret ? '••••••••' : 'Paste secret'}
            value={secretDraft}
            onChange={(e) => setSecretDraft(e.target.value)}
          />
          <Button
            size="sm"
            variant="secondary"
            className="h-10 @lg:h-8"
            disabled={!secretDraft.trim()}
            onClick={() =>
              setSecret.mutate(
                { name: 'google.client_secret', value: secretDraft },
                { onSuccess: () => setSecretDraft(''), onError: fail },
              )
            }
          >
            Save
          </Button>
        </div>
      </SettingRow>
      <SettingRow
        label="Connection"
        hint={
          tokenReentry
            ? 'Needs re-entry: connect Google again (the saved sign-in is no longer readable).'
            : (status?.message ?? status?.label ?? 'Not configured')
        }
      >
        {connected ? (
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="secondary"
              className="h-10 @lg:h-8"
              onClick={() => action.mutate({ action: 'sync_now' }, { onError: fail })}
            >
              Sync now
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-10 @lg:h-8"
              data-testid="settings-google-disconnect"
              onClick={() =>
                action.mutate({ action: 'disconnect' }, { onSuccess: () => setCals(null), onError: fail })
              }
            >
              Disconnect
            </Button>
          </div>
        ) : (
          <Button
            size="sm"
            className="h-10 @lg:h-8"
            data-testid="settings-google-connect"
            disabled={!clientId || !hasSecret || action.isPending}
            onClick={() =>
              action.mutate(
                { action: 'connect' },
                {
                  onSuccess: (r) => {
                    toast(
                      r.missing_scopes?.length
                        ? `Connected, but missing: ${r.missing_scopes.join(', ')}`
                        : 'Connected to Google Calendar',
                      'success',
                    );
                    loadCalendars();
                  },
                  onError: fail,
                },
              )
            }
          >
            {action.isPending ? 'Waiting for the browser…' : 'Connect'}
          </Button>
        )}
      </SettingRow>
      {connected ? (
        <div className="rounded-lg border bg-card px-4 py-3 text-sm">
          <div className="mb-2 flex items-center justify-between gap-3">
            <span>Calendars to import (as protected meetings)</span>
            <Button size="xs" variant="ghost" className="h-10 @lg:h-6" onClick={loadCalendars}>
              {cals ? 'Refresh' : 'Show calendars'}
            </Button>
          </div>
          {cals
            ?.filter((c) => !c.isAppCalendar)
            .map((c) => (
              <label key={c.id} className="flex min-h-10 items-center gap-2 py-1 break-words @lg:min-h-0">
                <input
                  type="checkbox"
                  checked={c.selected}
                  onChange={(e) => {
                    const next = cals.map((x) => (x.id === c.id ? { ...x, selected: e.target.checked } : x));
                    setCals(next);
                    void run('calendar_action', {
                      action: 'select',
                      calendarIds: next.filter((x) => x.selected && !x.isAppCalendar).map((x) => x.id),
                    }).catch(fail);
                  }}
                />
                {c.summary}
                {c.primary ? <span className="text-xs text-muted-foreground">primary</span> : null}
              </label>
            ))}
          <p className="mt-1 text-xs text-muted-foreground">
            Blocks you mark for publishing go one way to a separate “Founder OS” calendar. Your other
            calendars are never edited.
          </p>
        </div>
      ) : null}
      <SettingRow label="All-day events" hint="Off: skipped. On: imported as busy, protected blocks.">
        <Switch
          checked={allDay === 'block'}
          aria-label="Import all-day events as busy"
          onCheckedChange={(v) => setPref.mutate({ key: 'google.all_day', value: v ? 'block' : 'skip' })}
        />
      </SettingRow>
    </div>
  );
}
