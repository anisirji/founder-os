import { useCallback, useState } from 'react';
import type { SectionMeta } from '../../../lib/collect';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Switch } from '../../../components/ui/switch';
import { toast } from '../../../components/toast';
import { usePreference, useSetPreference } from '../../../hooks/preferences';
import { useSecretStatus, useSetSecret } from '../../../hooks/secrets';
import { useCommandMutation, useCommandQuery } from '../../../lib/query';
import { SettingRow } from '../SettingRow';
import { TAP } from '../mcp/tap';
import { useMcpRemoteEvents } from '../mcp/useMcpRemoteEvents';

export const section: SectionMeta = {
  id: 'mcp-remote',
  title: 'Remote access (ChatGPT, Codex anywhere)',
  order: 610,
  group: 'remote',
};

/** Placeholder for the named-tunnel hostname (DECISIONS §33); you type your own. */
const EXAMPLE_HOSTNAME = 'os.example.com';

const DEFAULT_REMOTE = {
  enabled: false,
  mode: 'quick' as const,
  hostname: null as string | null,
  port: 7458,
  cloudflaredPath: null as string | null,
};

const STATE_TONE = {
  online: 'success',
  starting: 'info',
  reconnecting: 'warning',
  error: 'danger',
  stopped: 'neutral',
} as const;

const SCOPE_LABEL: Record<string, string> = {
  'tools:core': 'Core',
  'tools:jobs': 'Jobs',
  'tools:extended': 'Planning + tracking',
};

/**
 * DECISIONS §32: a Cloudflare tunnel to an OAuth-protected MCP endpoint, so ChatGPT can reach this Mac while it is
 * awake. Sign-ins are approved here (consent cards); connected clients can be revoked; remote calls are audited.
 */
export default function McpRemoteSection() {
  const pref = usePreference('mcp.remote') ?? DEFAULT_REMOTE;
  const set = useSetPreference();
  const status = useCommandQuery(
    'get_mcp_status',
    {},
    { entities: ['preferences', 'secrets'], refetchInterval: 4_000 },
  );
  const requests = useCommandQuery(
    'list_mcp_oauth_requests',
    {},
    { refetchInterval: pref.enabled ? 3_000 : false },
  );
  const clients = useCommandQuery('list_mcp_oauth_clients', {});
  const audit = useCommandQuery('list_mcp_remote_audit', { limit: 12 });
  const refetchAll = useCallback(() => {
    void status.refetch();
    void requests.refetch();
    void clients.refetch();
    void audit.refetch();
  }, [status, requests, clients, audit]);
  useMcpRemoteEvents(refetchAll);

  const install = useCommandMutation('install_cloudflared');
  const copyItem = useCommandMutation('copy_setup_guide_item');
  const setSecret = useSetSecret();
  const [host, setHost] = useState<string | null>(null);
  const [token, setToken] = useState('');
  const r = status.data?.remote;
  const tunnelSecret = useSecretStatus(['mcp.tunnel_token']);
  const tunnelReentry = !!tunnelSecret.data?.needs_reentry?.['mcp.tunnel_token'];
  const save = (patch: Partial<typeof pref>) =>
    set.mutate(
      { key: 'mcp.remote', value: { ...pref, ...patch } },
      { onError: (e) => toast(e.message, 'error') },
    );

  return (
    <div className="flex flex-col gap-2" data-testid="settings-section-mcp-remote">
      <SettingRow
        label="Remote access"
        hint="Lets ChatGPT and Codex anywhere reach your MCP through a secure Cloudflare tunnel while this Mac is awake. Clients sign in with OAuth (you approve them here) or use an access token."
      >
        <span
          data-testid="settings-mcp-remote-toggle"
          data-state={pref.enabled ? 'on' : 'off'}
          className="inline-flex"
        >
          <Switch
            className={TAP.switch}
            checked={pref.enabled}
            aria-label="Remote access"
            onCheckedChange={(v) => save({ enabled: v })}
          />
        </span>
      </SettingRow>

      <div
        className="flex flex-col gap-2 rounded-lg border bg-card px-4 py-3"
        data-testid="settings-mcp-remote-status"
      >
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm">Status</span>
          <Badge tone={STATE_TONE[r?.state ?? 'stopped']} data-testid="mcp-remote-state">
            {r?.state ?? 'stopped'}
          </Badge>
        </div>
        {r?.mcp_url ? (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <code
              className="min-w-0 rounded bg-surface-2 px-2 py-1 text-xs break-all sm:flex-1 sm:truncate"
              data-testid="mcp-remote-url"
            >
              {r.mcp_url}
            </code>
            <Button
              size="sm"
              variant="secondary"
              className={TAP.sm}
              data-testid="mcp-remote-copy-url"
              onClick={() =>
                copyItem.mutate(
                  { key: 'chatgpt.url' },
                  {
                    onSuccess: () => toast('MCP URL copied', 'success'),
                    onError: (e) => toast(e.message, 'error'),
                  },
                )
              }
            >
              Copy
            </Button>
          </div>
        ) : null}
        {!r?.mcp_url && pref.mode === 'named' && pref.hostname ? (
          <span className="text-xs break-all text-muted-foreground" data-testid="mcp-remote-stable-url">
            Connection URL (when online): <code>https://{pref.hostname}/mcp</code>
          </span>
        ) : null}
        {r?.error ? (
          <p className="text-xs break-words text-danger" data-testid="mcp-remote-error">
            {r.error}
          </p>
        ) : null}
        {pref.mode === 'quick' && pref.enabled ? (
          <p className="text-xs text-muted-foreground">
            Quick tunnel: the URL changes whenever the tunnel restarts. Use a named tunnel for a permanent
            URL.
          </p>
        ) : null}
        {r && !r.cloudflared.found ? (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
            <span className="text-xs text-muted-foreground">
              cloudflared (Cloudflare's open-source tunnel client) is needed. It is downloaded from GitHub and
              checked against a pinned checksum.
            </span>
            <Button
              size="sm"
              className={TAP.sm}
              data-testid="mcp-remote-install"
              disabled={install.isPending}
              onClick={() =>
                install.mutate(
                  {},
                  {
                    onSuccess: (d) => toast(`cloudflared ${d.version} installed`, 'success'),
                    onError: (e) => toast(e.message, 'error'),
                  },
                )
              }
            >
              {install.isPending ? 'Installing…' : 'Install cloudflared'}
            </Button>
          </div>
        ) : r?.cloudflared.path ? (
          <span className="text-xs break-all text-muted-foreground">cloudflared: {r.cloudflared.path}</span>
        ) : null}
      </div>

      <SettingRow
        label="Tunnel type"
        hint="Quick: no account, temporary URL. Named: your Cloudflare tunnel and hostname."
      >
        <select
          aria-label="Tunnel type"
          data-testid="settings-mcp-remote-mode"
          value={pref.mode}
          onChange={(e) => {
            const mode = e.target.value as 'quick' | 'named';
            save({ mode });
          }}
          className={`rounded-md border bg-surface px-2 text-xs ${TAP.select}`}
        >
          <option value="quick">Quick tunnel</option>
          <option value="named">Named tunnel</option>
        </select>
      </SettingRow>
      {pref.mode === 'named' ? (
        <>
          <SettingRow
            label="Public hostname"
            hint={`Route it in Cloudflare to http://127.0.0.1:${pref.port}`}
          >
            <Input
              className={`w-56 ${TAP.input}`}
              placeholder={EXAMPLE_HOSTNAME}
              data-testid="settings-mcp-remote-hostname"
              value={host ?? pref.hostname ?? ''}
              onChange={(e) => setHost(e.target.value)}
              onBlur={() => {
                if (host === null) return;
                const v = host.trim().toLowerCase() || null;
                setHost(null);
                if (v !== pref.hostname) save({ hostname: v });
              }}
            />
          </SettingRow>
          <SettingRow
            label="Tunnel token"
            hint={
              tunnelReentry
                ? 'Needs re-entry: saved before the rename and no longer readable. Paste it again.'
                : r?.has_tunnel_token
                  ? 'Stored in the Keychain.'
                  : 'From Cloudflare Zero Trust → Tunnels. Stored in the Keychain.'
            }
          >
            <div className="flex gap-2">
              <Input
                type="password"
                className={`w-48 ${TAP.input}`}
                data-needs-reentry={tunnelReentry ? 'true' : 'false'}
                placeholder={tunnelReentry ? 'Needs re-entry' : r?.has_tunnel_token ? '••••••••' : 'eyJ…'}
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
              <Button
                size="sm"
                variant="secondary"
                className={TAP.sm}
                disabled={!token.trim()}
                onClick={() =>
                  setSecret.mutate(
                    { name: 'mcp.tunnel_token', value: token },
                    { onSuccess: () => (setToken(''), toast('Tunnel token saved', 'success')) },
                  )
                }
              >
                Save
              </Button>
            </div>
          </SettingRow>
        </>
      ) : null}

      <div
        className="flex flex-col gap-2 rounded-lg border bg-card px-4 py-3"
        data-testid="mcp-oauth-requests"
      >
        <span className="text-sm">Connection requests</span>
        {(requests.data ?? []).length === 0 ? (
          <p className="text-xs text-muted-foreground">
            None. When ChatGPT or another app signs in, approve it here after checking the code on its page.
          </p>
        ) : (
          (requests.data ?? []).map((q) => <ConsentCard key={q.id} req={q} onDone={refetchAll} />)
        )}
      </div>

      <div
        className="flex flex-col gap-2 rounded-lg border bg-card px-4 py-3"
        data-testid="mcp-oauth-clients"
      >
        <span className="text-sm">Connected clients</span>
        {(clients.data ?? []).length === 0 ? (
          <p className="text-xs text-muted-foreground">No remote clients yet.</p>
        ) : (
          (clients.data ?? []).map((c) => <ClientRow key={c.id} client={c} onDone={refetchAll} />)
        )}
      </div>

      {(audit.data ?? []).length ? (
        <div
          className="flex flex-col gap-1 rounded-lg border bg-card px-4 py-3"
          data-testid="mcp-remote-audit"
        >
          <span className="text-sm">Recent remote activity</span>
          <ul className="flex flex-col gap-1 text-xs text-muted-foreground sm:gap-0.5">
            {(audit.data ?? []).map((a) => (
              <li key={a.id} className={a.ok ? 'break-words' : 'break-words text-danger'}>
                {new Date(a.at).toLocaleTimeString()} · {a.clientName ?? 'unknown client'} · {a.event}
                {a.tool ? ` ${a.tool}` : ''}
                {a.detail ? ` · ${a.detail}` : ''}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function ConsentCard({
  req,
  onDone,
}: {
  req: {
    id: string;
    clientName: string;
    redirectHost: string;
    scopes: string[];
    displayCode: string;
    clientKind: string;
  };
  onDone: () => void;
}) {
  const decide = useCommandMutation('decide_mcp_oauth_request');
  const [scopes, setScopes] = useState<string[]>(req.scopes);
  const act = (decision: 'approve' | 'deny') =>
    decide.mutate(
      { id: req.id, decision, ...(decision === 'approve' ? { scopes } : {}) },
      {
        onSuccess: () => {
          toast(decision === 'approve' ? `${req.clientName} connected` : 'Request denied', 'info');
          onDone();
        },
        onError: (e) => toast(e.message, 'error'),
      },
    );
  return (
    <div className="flex flex-col gap-2 rounded-md border px-3 py-2" data-testid="mcp-oauth-request">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="min-w-0 text-sm break-words">
          <strong>{req.clientName}</strong>{' '}
          <span className="text-xs text-muted-foreground">via {req.redirectHost}</span>
        </span>
        <code
          className="rounded bg-surface-2 px-2 py-0.5 text-sm tracking-widest whitespace-nowrap"
          data-testid="mcp-oauth-request-code"
        >
          {req.displayCode}
        </code>
      </div>
      <p className="text-xs text-muted-foreground">
        Approve only if you just connected this app and its page shows the same code.
      </p>
      <div className="flex flex-wrap gap-x-4 gap-y-0 text-xs sm:gap-3">
        {req.scopes.map((s) => (
          <label key={s} className={TAP.check}>
            <input
              type="checkbox"
              className="size-4 sm:size-auto"
              checked={scopes.includes(s)}
              onChange={(e) => setScopes(e.target.checked ? [...scopes, s] : scopes.filter((x) => x !== s))}
            />
            {SCOPE_LABEL[s] ?? s}
          </label>
        ))}
      </div>
      <div className="flex gap-2">
        <Button
          size="sm"
          className={`flex-1 sm:flex-none ${TAP.sm}`}
          data-testid="mcp-oauth-approve"
          disabled={!scopes.length || decide.isPending}
          onClick={() => act('approve')}
        >
          Approve
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className={`flex-1 sm:flex-none ${TAP.sm}`}
          data-testid="mcp-oauth-deny"
          disabled={decide.isPending}
          onClick={() => act('deny')}
        >
          Deny
        </Button>
      </div>
    </div>
  );
}

function ClientRow({
  client,
  onDone,
}: {
  client: {
    id: string;
    name: string;
    redirectHosts: string[];
    scopes: string[];
    lastUsedAt: string | null;
    activeTokens: number;
  };
  onDone: () => void;
}) {
  const revoke = useCommandMutation('revoke_mcp_oauth_client');
  return (
    <div
      className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
      data-testid="mcp-oauth-client"
    >
      <div className="flex min-w-0 flex-col">
        <span className="text-sm break-words">
          {client.name}{' '}
          <span className="text-xs text-muted-foreground">· {client.redirectHosts.join(', ')}</span>
        </span>
        <span className="text-xs text-muted-foreground">
          {client.scopes.map((s) => SCOPE_LABEL[s] ?? s).join(', ') || 'no active access'}
          {client.lastUsedAt ? ` · last used ${new Date(client.lastUsedAt).toLocaleString()}` : ''}
        </span>
      </div>
      <Button
        size="sm"
        variant="ghost"
        className={`-ml-2.5 self-start sm:ml-0 sm:self-auto ${TAP.sm}`}
        data-testid="mcp-oauth-revoke"
        onClick={() =>
          revoke.mutate(
            { id: client.id },
            {
              onSuccess: () => (toast(`${client.name} disconnected`, 'info'), onDone()),
              onError: (e) => toast(e.message, 'error'),
            },
          )
        }
      >
        Revoke
      </Button>
    </div>
  );
}
