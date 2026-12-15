import { useEffect, useState } from 'react';
import { KeyRound, Laptop, ShieldCheck, ShieldAlert } from 'lucide-react';
import type { SectionMeta } from '../../../lib/collect';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Switch } from '../../../components/ui/switch';
import { toast } from '../../../components/toast';
import { usePreference, useSetPreference } from '../../../hooks/preferences';
import { onEvent } from '../../../lib/ani';
import { useCommandMutation, useCommandQuery } from '../../../lib/query';
import { CSRF_HEADER, isWeb } from '../../../lib/webBridge';
import { Markdown } from '../../../chat/Markdown';
import { SettingRow } from '../SettingRow';
import { TAP } from '../mcp/tap';

export const section: SectionMeta = { id: 'web-access', title: 'Web access', order: 630, group: 'remote' };

const DEFAULT_WEB = {
  enabled: false,
  hostname: null as string | null,
  localPort: null as number | null,
  ownerEmail: null as string | null,
  access: { teamDomain: null as string | null, aud: null as string | null },
};
type WebPref = typeof DEFAULT_WEB;

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '—');

function shortAgent(ua: string | null): string {
  if (!ua) return 'Unknown browser';
  const device = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Mac/.test(ua)
          ? 'Mac'
          : /Windows/.test(ua)
            ? 'Windows'
            : 'Browser';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Chrome\//.test(ua)
      ? 'Chrome'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Safari\//.test(ua)
          ? 'Safari'
          : '';
  return browser ? `${device} · ${browser}` : device;
}

/**
 * DECISIONS §34–35: the web version at https://os.example.com (same UI, commands, data, undo) behind two locks —
 * Cloudflare Access (owner email) and passkeys. New devices are paired with a one-time code shown here.
 * In a browser this section is read-only for the configuration (it is changed on the Mac) but can pair devices,
 * sign browsers out and remove passkeys.
 */
export default function WebAccessSection() {
  const web = isWeb();
  const pref = (usePreference('web') as WebPref | undefined) ?? DEFAULT_WEB;
  const set = useSetPreference();
  const status = useCommandQuery('get_web_status', {}, { entities: ['preferences'], refetchInterval: 5_000 });
  const audit = useCommandQuery('list_web_audit', { limit: 10 });
  const guide = useCommandQuery('get_setup_guide', {});
  const createCode = useCommandMutation('create_web_pairing_code');
  const cancelCode = useCommandMutation('cancel_web_pairing_code');
  const revokeSession = useCommandMutation('revoke_web_session');
  const revokePasskey = useCommandMutation('revoke_web_passkey');
  const [code, setCode] = useState<{ code: string; expiresAt: string; at: number } | null>(null);
  const [draft, setDraft] = useState<
    Partial<{ hostname: string; ownerEmail: string; teamDomain: string; aud: string; localPort: string }>
  >({});
  const [showSteps, setShowSteps] = useState(false);
  const s = status.data;
  const { refetch: refetchStatus } = status;
  const { refetch: refetchAudit } = audit;

  useEffect(
    () =>
      onEvent('web:changed', () => {
        void refetchStatus();
        void refetchAudit();
      }),
    [refetchStatus, refetchAudit],
  );
  // a code that was used, cancelled or expired disappears (status fetched after the code was made says so)
  const shownCode =
    code &&
    (status.dataUpdatedAt <= code.at || (s?.pairing.active && s.pairing.expires_at === code.expiresAt))
      ? code
      : null;

  const save = (patch: Partial<WebPref>) =>
    set.mutate(
      { key: 'web', value: { ...pref, ...patch } },
      { onError: (e) => toast(e.message, 'error'), onSuccess: () => setDraft({}) },
    );
  const text = (k: keyof typeof draft, fallback: string | null | number) =>
    draft[k] ?? (fallback === null ? '' : String(fallback));
  const nullable = (v: string) => (v.trim() ? v.trim() : null);

  const pairNew = () =>
    createCode.mutate(
      {},
      { onSuccess: (c) => setCode({ ...c, at: Date.now() }), onError: (e) => toast(e.message, 'error') },
    );

  async function signOutHere() {
    await fetch('/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { [CSRF_HEADER]: '1' },
    });
    window.location.assign('/login');
  }

  const webSteps = (guide.data?.steps ?? []).filter((x) => x.category === 'web');

  return (
    <div className="flex flex-col gap-2" data-testid="settings-section-web-access">
      <SettingRow
        label="Web version"
        hint={
          web
            ? 'You are using the web version. Its settings are changed in Founder OS on your Mac.'
            : 'Open Founder OS in a browser at your Remote access hostname while this Mac is awake. Needs Remote access (Settings → MCP) and a passkey per device.'
        }
      >
        <span
          data-testid="settings-web-toggle"
          data-state={pref.enabled ? 'on' : 'off'}
          className="inline-flex"
        >
          <Switch
            className={TAP.switch}
            checked={pref.enabled}
            disabled={web}
            aria-label="Web version"
            onCheckedChange={(v) => save({ enabled: v })}
          />
        </span>
      </SettingRow>

      <div
        className="flex flex-col gap-3 rounded-lg border bg-card px-4 py-3"
        data-testid="settings-web-status"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <span className="text-sm">Public URL</span>
          {s?.public_url ? (
            <a
              href={s.public_url}
              target="_blank"
              rel="noreferrer"
              className="max-w-full min-w-0 truncate text-sm text-primary"
              data-testid="web-public-url"
            >
              {s.public_url}
            </a>
          ) : (
            <span className="text-xs text-muted-foreground">
              {pref.enabled ? `Remote access is ${s?.remote.state ?? 'stopped'}` : 'Off'}
            </span>
          )}
        </div>
        {s?.local.url ? (
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <span className="text-sm">On this Mac</span>
            <code className="min-w-0 text-xs break-all" data-testid="web-local-url">
              {s.local.url}
            </code>
          </div>
        ) : null}
        {s?.local.error ? <p className="text-xs break-words text-danger">{s.local.error}</p> : null}
        {!web ? (
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Web hostname (passkey domain)
              <Input
                value={text('hostname', pref.hostname)}
                placeholder="os.example.com"
                onChange={(e) => setDraft({ ...draft, hostname: e.target.value })}
                onBlur={() => draft.hostname !== undefined && save({ hostname: nullable(draft.hostname) })}
                className={TAP.input}
                data-testid="web-hostname"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Owner email (Cloudflare Access identity)
              <Input
                value={text('ownerEmail', pref.ownerEmail)}
                placeholder="you@example.com"
                type="email"
                onChange={(e) => setDraft({ ...draft, ownerEmail: e.target.value })}
                onBlur={() =>
                  draft.ownerEmail !== undefined && save({ ownerEmail: nullable(draft.ownerEmail) })
                }
                className={TAP.input}
                data-testid="web-owner-email"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Local browser port (empty = off)
              <Input
                value={text('localPort', pref.localPort)}
                placeholder="off"
                inputMode="numeric"
                onChange={(e) => setDraft({ ...draft, localPort: e.target.value })}
                onBlur={() =>
                  draft.localPort !== undefined &&
                  save({ localPort: draft.localPort.trim() ? Number(draft.localPort.trim()) : null })
                }
                className={TAP.input}
                data-testid="web-local-port"
              />
            </label>
          </div>
        ) : null}
      </div>

      <div
        className="flex flex-col gap-2 rounded-lg border bg-card px-4 py-3"
        data-testid="settings-web-access-cf"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <span className="text-sm">Cloudflare Access</span>
          {s?.access.configured ? (
            s.access.last_ok ? (
              <Badge
                tone="success"
                className="max-w-full whitespace-normal break-all"
                data-testid="web-access-state"
              >
                <ShieldCheck className="size-3" /> JWT verified for {s.access.last_ok.email}
              </Badge>
            ) : (
              <Badge tone="info" data-testid="web-access-state">
                Required — no request seen yet
              </Badge>
            )
          ) : (
            <Badge tone="warning" data-testid="web-access-state">
              Not configured
            </Badge>
          )}
        </div>
        {s?.access.last_error && (!s.access.last_ok || s.access.last_error.at > s.access.last_ok.at) ? (
          <p className="text-xs break-words text-danger">
            <ShieldAlert className="mr-1 inline size-3.5 align-[-2px]" /> Last refused request (
            {when(s.access.last_error.at)}): {s.access.last_error.reason}
          </p>
        ) : null}
        {!web ? (
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Team domain
              <Input
                value={text('teamDomain', pref.access.teamDomain)}
                placeholder="yourteam.cloudflareaccess.com"
                onChange={(e) => setDraft({ ...draft, teamDomain: e.target.value })}
                onBlur={() =>
                  draft.teamDomain !== undefined &&
                  save({ access: { ...pref.access, teamDomain: nullable(draft.teamDomain) } })
                }
                className={TAP.input}
                data-testid="web-access-team"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Application Audience (AUD) tag
              <Input
                value={text('aud', pref.access.aud)}
                placeholder="64-character tag"
                onChange={(e) => setDraft({ ...draft, aud: e.target.value })}
                onBlur={() =>
                  draft.aud !== undefined && save({ access: { ...pref.access, aud: nullable(draft.aud) } })
                }
                className={TAP.input}
                data-testid="web-access-aud"
              />
            </label>
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">
          When both are set, every web request through the tunnel must carry Cloudflare&apos;s signed Access
          token for the owner email. MCP, OAuth and /.well-known paths are never checked (they have their own
          sign-in).
        </p>
      </div>

      <div
        className="flex flex-col gap-2 rounded-lg border bg-card px-4 py-3"
        data-testid="settings-web-pairing"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-0.5">
            <span className="text-sm">Add a device</span>
            <span className="text-xs text-muted-foreground">
              On the new phone or computer, open the web version and choose “Add this device”, then type this
              code.
            </span>
          </div>
          <Button
            size="sm"
            className={`w-full sm:w-auto ${TAP.sm}`}
            onClick={pairNew}
            disabled={createCode.isPending}
            data-testid="web-pair-new"
          >
            <KeyRound /> Pair a new device
          </Button>
        </div>
        {shownCode ? (
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md bg-surface-2 px-3 py-2">
            <code
              className="font-mono text-2xl font-semibold tracking-[0.2em] whitespace-nowrap text-primary"
              data-testid="web-pairing-code"
            >
              {shownCode.code}
            </code>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              valid until {new Date(shownCode.expiresAt).toLocaleTimeString()}
              <Button
                size="xs"
                variant="ghost"
                className={TAP.xs}
                onClick={() => cancelCode.mutate({}, { onSuccess: () => setCode(null) })}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : s?.pairing.active ? (
          <p className="text-xs text-muted-foreground">
            A pairing code is active until {when(s.pairing.expires_at)}.
          </p>
        ) : null}
      </div>

      <div
        className="flex flex-col gap-2 rounded-lg border bg-card px-4 py-3"
        data-testid="settings-web-passkeys"
      >
        <span className="text-sm">Signed-in devices</span>
        {s?.passkeys.length ? (
          s.passkeys.map((p) => (
            <div
              key={p.id}
              className="flex items-start justify-between gap-3 text-sm sm:items-center"
              data-testid="web-passkey-row"
            >
              <span className="min-w-0 break-words max-sm:pt-2.5 sm:truncate">
                <KeyRound className="mr-1.5 inline size-3.5 text-muted-foreground" />
                {p.device_name}{' '}
                <span className="text-xs text-muted-foreground max-sm:mt-0.5 max-sm:block">
                  <span className="max-sm:hidden">· </span>
                  {p.kind === 'browser' ? 'browser with password · ' : ''}
                  {p.rp_id} · last used {when(p.last_used_at)}
                </span>
              </span>
              <Button
                size="xs"
                variant="ghost"
                className={TAP.xs}
                onClick={() =>
                  revokePasskey.mutate(
                    { id: p.id },
                    {
                      onSuccess: () => toast('Passkey removed', 'success'),
                      onError: (e) => toast(e.message, 'error'),
                    },
                  )
                }
              >
                Remove
              </Button>
            </div>
          ))
        ) : (
          <p className="text-xs text-muted-foreground">No devices yet.</p>
        )}
      </div>

      <div
        className="flex flex-col gap-2 rounded-lg border bg-card px-4 py-3"
        data-testid="settings-web-sessions"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <span className="text-sm">Signed-in browsers</span>
          {web ? (
            <Button
              size="xs"
              variant="secondary"
              className={TAP.xs}
              onClick={() => void signOutHere()}
              data-testid="web-logout"
            >
              Sign out of this browser
            </Button>
          ) : null}
        </div>
        {s?.sessions.length ? (
          s.sessions.map((x) => (
            <div
              key={x.id}
              className="flex items-start justify-between gap-3 text-sm sm:items-center"
              data-testid="web-session-row"
            >
              <span className="min-w-0 break-words max-sm:pt-2.5 sm:truncate">
                <Laptop className="mr-1.5 inline size-3.5 text-muted-foreground" />
                {x.device_name ?? shortAgent(x.user_agent)}{' '}
                <span className="text-xs text-muted-foreground max-sm:mt-0.5 max-sm:block">
                  <span className="max-sm:hidden">· </span>
                  {shortAgent(x.user_agent)} · {x.ip ?? '?'} · active {when(x.last_seen_at)}
                </span>
                {x.current ? (
                  <Badge tone="info" className="ml-2">
                    This browser
                  </Badge>
                ) : null}
              </span>
              <Button
                size="xs"
                variant="ghost"
                className={TAP.xs}
                onClick={() =>
                  x.current
                    ? void signOutHere()
                    : revokeSession.mutate(
                        { id: x.id },
                        {
                          onSuccess: () => toast('Signed out', 'success'),
                          onError: (e) => toast(e.message, 'error'),
                        },
                      )
                }
              >
                Sign out
              </Button>
            </div>
          ))
        ) : (
          <p className="text-xs text-muted-foreground">Nobody is signed in on the web.</p>
        )}
      </div>

      {audit.data?.length ? (
        <details className="rounded-lg border bg-card px-4 py-3 text-sm">
          <summary className="cursor-pointer max-sm:-my-3 max-sm:py-3">Recent web activity</summary>
          <ul className="mt-2 flex flex-col gap-1 text-xs text-muted-foreground" data-testid="web-audit">
            {audit.data.map((a) => (
              <li key={a.id} className={a.ok ? 'break-words' : 'break-words text-danger'}>
                {when(a.at)} · {a.event}
                {a.command ? ` ${a.command}` : ''}
                {a.detail ? ` — ${a.detail}` : ''}
                {a.ip ? ` · ${a.ip}` : ''}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {webSteps.length ? (
        <div className="min-w-0 rounded-lg border bg-card px-4 py-3 break-words">
          <button
            type="button"
            className="text-left text-sm text-primary max-sm:-my-3 max-sm:min-h-10 max-sm:w-full max-sm:py-3"
            onClick={() => setShowSteps((v) => !v)}
            data-testid="web-setup-toggle"
          >
            {showSteps ? 'Hide setup steps' : 'Setup steps (Cloudflare Access, pairing, home screen)'}
          </button>
          {showSteps
            ? webSteps.map((st) => (
                <div key={st.key} className="mt-3 text-sm" data-testid={`web-setup-${st.key}`}>
                  <h3 className="mb-1 font-medium">{st.title}</h3>
                  <Markdown text={st.body} />
                </div>
              ))
            : null}
        </div>
      ) : null}
    </div>
  );
}
