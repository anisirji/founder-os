import { useCallback, useState } from 'react';
import type { SectionMeta } from '../../../lib/collect';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { toast } from '../../../components/toast';
import { usePreference } from '../../../hooks/preferences';
import { useCommandMutation, useCommandQuery } from '../../../lib/query';
import { SettingRow } from '../SettingRow';
import { TAP } from '../mcp/tap';
import { useMcpRemoteEvents } from '../mcp/useMcpRemoteEvents';

export const section: SectionMeta = {
  id: 'mcp-tokens',
  title: 'Access tokens (Codex anywhere)',
  order: 615,
  group: 'remote',
};

type Group = 'core' | 'jobs' | 'extended';
const GROUPS: Array<{ id: Group; label: string }> = [
  { id: 'core', label: 'Core' },
  { id: 'jobs', label: 'Jobs' },
  { id: 'extended', label: 'Planning + tracking' },
];
const EXPIRY = [
  { value: 'never', label: 'Never expires', days: 0 },
  { value: '30', label: '30 days', days: 30 },
  { value: '90', label: '90 days', days: 90 },
  { value: '365', label: '1 year', days: 365 },
] as const;
const STATUS_TONE = { active: 'success', expired: 'warning', revoked: 'neutral' } as const;

/**
 * DECISIONS §36: per-device access tokens for Codex on other computers and in Codex cloud
 * (`bearer_token_env_var`). A new token is shown once; the app keeps only a hash. Tokens work only on the remote
 * URL (`/mcp` through the tunnel), within the tool groups chosen here and enabled for remote.
 */
export default function McpTokensSection() {
  const remote = usePreference('mcp.remote');
  const list = useCommandQuery('list_mcp_access_tokens', {}, { refetchInterval: 15_000 });
  const refetch = useCallback(() => void list.refetch(), [list]);
  useMcpRemoteEvents(refetch);
  const create = useCommandMutation('create_mcp_access_token');
  const [name, setName] = useState('');
  const [groups, setGroups] = useState<Group[]>(['core', 'jobs']);
  const [expiry, setExpiry] = useState<(typeof EXPIRY)[number]['value']>('90');
  const [note, setNote] = useState('');
  const [fresh, setFresh] = useState<{ name: string; token: string } | null>(null);
  const url = remote?.hostname ? `https://${remote.hostname}/mcp` : null;

  const submit = () => {
    const days = EXPIRY.find((e) => e.value === expiry)!.days;
    create.mutate(
      {
        name: name.trim(),
        groups,
        expiresAt: days ? new Date(Date.now() + days * 86_400_000).toISOString() : null,
        clientNote: note.trim() || null,
      },
      {
        onSuccess: (d) => {
          setFresh({ name: d.info.name, token: d.token });
          setName('');
          setNote('');
          refetch();
        },
        onError: (e) => toast(e.message, 'error'),
      },
    );
  };

  const tokens = list.data ?? [];
  return (
    <div className="flex flex-col gap-2" data-testid="settings-section-mcp-tokens">
      <p className="text-xs text-muted-foreground">
        For Codex on another computer or in Codex cloud: the token goes in the environment variable{' '}
        <code>FOUNDER_OS_TOKEN</code> and config.toml points at{' '}
        <code className="break-all" data-testid="mcp-tokens-url">
          {url ?? 'your remote MCP URL'}
        </code>{' '}
        with <code>bearer_token_env_var</code>. Works while this Mac is awake with Remote access on. Steps:
        Connect Codex → Codex.
      </p>

      {fresh ? (
        <div
          className="flex flex-col gap-2 rounded-lg border border-warning bg-card px-4 py-3"
          data-testid="mcp-token-created"
        >
          <span className="text-sm">
            Token for <strong>{fresh.name}</strong>. Copy it now: it is shown only once.
          </span>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <code
              className="min-w-0 rounded bg-surface-2 px-2 py-1 text-xs break-all select-all sm:flex-1"
              data-testid="mcp-token-value"
            >
              {fresh.token}
            </code>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="secondary"
                className={`flex-1 sm:flex-none ${TAP.sm}`}
                data-testid="mcp-token-copy"
                onClick={() =>
                  void navigator.clipboard
                    ?.writeText(fresh.token)
                    .then(() => toast('Token copied', 'success'))
                    .catch(() => toast('Copy failed: select the token and copy it', 'error'))
                }
              >
                Copy
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className={`flex-1 sm:flex-none ${TAP.sm}`}
                data-testid="mcp-token-done"
                onClick={() => setFresh(null)}
              >
                Done
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-2 rounded-lg border bg-card px-4 py-3" data-testid="mcp-token-form">
        <span className="text-sm">New token</span>
        <SettingRow label="Name" hint="The device or environment, e.g. Work laptop, Codex cloud.">
          <Input
            className={`w-56 ${TAP.input}`}
            placeholder="Work laptop"
            maxLength={80}
            data-testid="mcp-token-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </SettingRow>
        <SettingRow label="Tool groups" hint="Only groups also enabled for remote are usable.">
          <div className="flex flex-wrap gap-x-4 gap-y-0 text-xs sm:gap-3">
            {GROUPS.map((g) => (
              <label key={g.id} className={TAP.check}>
                <input
                  type="checkbox"
                  className="size-4 sm:size-auto"
                  data-testid={`mcp-token-group-${g.id}`}
                  checked={groups.includes(g.id)}
                  onChange={(e) =>
                    setGroups(e.target.checked ? [...groups, g.id] : groups.filter((x) => x !== g.id))
                  }
                />
                {g.label}
              </label>
            ))}
          </div>
        </SettingRow>
        <SettingRow label="Expires">
          <select
            aria-label="Expires"
            data-testid="mcp-token-expiry"
            value={expiry}
            onChange={(e) => setExpiry(e.target.value as typeof expiry)}
            className={`rounded-md border bg-surface px-2 text-xs ${TAP.select}`}
          >
            {EXPIRY.map((x) => (
              <option key={x.value} value={x.value}>
                {x.label}
              </option>
            ))}
          </select>
        </SettingRow>
        <SettingRow label="Note (optional)" hint="Which client this is for, for your own reference.">
          <Input
            className={`w-56 ${TAP.input}`}
            placeholder="Codex CLI on the work laptop"
            maxLength={200}
            data-testid="mcp-token-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </SettingRow>
        <div>
          <Button
            size="sm"
            className={`w-full sm:w-auto ${TAP.sm}`}
            data-testid="mcp-token-create"
            disabled={!name.trim() || !groups.length || create.isPending}
            onClick={submit}
          >
            Create token
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-2 rounded-lg border bg-card px-4 py-3" data-testid="mcp-token-list">
        <span className="text-sm">Tokens</span>
        {tokens.length === 0 ? (
          <p className="text-xs text-muted-foreground">No access tokens yet.</p>
        ) : (
          tokens.map((t) => <TokenRow key={t.id} token={t} onDone={refetch} />)
        )}
      </div>
    </div>
  );
}

function TokenRow({
  token: t,
  onDone,
}: {
  token: {
    id: string;
    name: string;
    displayPrefix: string;
    groups: string[];
    expiresAt: string | null;
    clientNote: string | null;
    lastUsedAt: string | null;
    lastUsedIp: string | null;
    status: 'active' | 'expired' | 'revoked';
  };
  onDone: () => void;
}) {
  const revoke = useCommandMutation('revoke_mcp_access_token');
  const label = (g: string) => GROUPS.find((x) => x.id === g)?.label ?? g;
  return (
    <div
      className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
      data-testid="mcp-token-row"
      data-status={t.status}
    >
      <div className="flex min-w-0 flex-col">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
          <span className="min-w-0 break-words">{t.name}</span>
          <code className="text-xs text-muted-foreground">{t.displayPrefix}…</code>
          <Badge tone={STATUS_TONE[t.status]}>{t.status}</Badge>
        </span>
        <span className="text-xs break-words text-muted-foreground">
          {t.groups.map(label).join(', ')}
          {t.expiresAt ? ` · expires ${new Date(t.expiresAt).toLocaleDateString()}` : ' · no expiry'}
          {t.lastUsedAt
            ? ` · last used ${new Date(t.lastUsedAt).toLocaleString()}${t.lastUsedIp ? ` from ${t.lastUsedIp}` : ''}`
            : ' · never used'}
          {t.clientNote ? ` · ${t.clientNote}` : ''}
        </span>
      </div>
      {t.status === 'active' ? (
        <Button
          size="sm"
          variant="ghost"
          className={`-ml-2.5 self-start sm:ml-0 sm:self-auto ${TAP.sm}`}
          data-testid="mcp-token-revoke"
          disabled={revoke.isPending}
          onClick={() =>
            revoke.mutate(
              { id: t.id },
              {
                onSuccess: () => (toast(`${t.name} revoked`, 'info'), onDone()),
                onError: (e) => toast(e.message, 'error'),
              },
            )
          }
        >
          Revoke
        </Button>
      ) : null}
    </div>
  );
}
