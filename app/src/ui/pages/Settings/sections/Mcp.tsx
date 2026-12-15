import { useState } from 'react';
import type { SectionMeta } from '../../../lib/collect';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Switch } from '../../../components/ui/switch';
import { toast } from '../../../components/toast';
import { McpApprovalCards } from '../../../components/connect/McpApprovalCards';
import { usePreference, useSetPreference } from '../../../hooks/preferences';
import { useCommandMutation, useCommandQuery } from '../../../lib/query';
import { SettingRow } from '../SettingRow';
import { McpGroups } from '../mcp/McpGroups';
import { TAP } from '../mcp/tap';

export const section: SectionMeta = { id: 'mcp', title: 'MCP server', order: 600, group: 'remote' };

const CLIENTS = [
  { value: 'claudeCode', label: 'Claude Code (HTTP)' },
  { value: 'claudeDesktop', label: 'Claude Desktop (stdio)' },
  { value: 'command', label: '`claude mcp add` command' },
  { value: 'http', label: 'Generic HTTP' },
] as const;

/**
 * SPEC §11: local MCP server, off by default; token in the Keychain; bulk changes need approval (DECISIONS §23);
 * tool groups per connection type (DECISIONS §32). Remote access and the setup guide are the next two sections.
 */
export default function McpSection() {
  const pref = usePreference('mcp') ?? { enabled: false, port: 7457 };
  const set = useSetPreference();
  const status = useCommandQuery(
    'get_mcp_status',
    {},
    { entities: ['preferences', 'secrets'], refetchInterval: 5_000 },
  );
  const copy = useCommandMutation('copy_mcp_client_config');
  const regen = useCommandMutation('regenerate_mcp_token');
  const history = useCommandQuery('list_mcp_approvals', { limit: 10 }, { entities: ['mcp_approvals'] });
  const [client, setClient] = useState<(typeof CLIENTS)[number]['value']>('claudeCode');
  const [portDraft, setPortDraft] = useState<string | null>(null);
  const s = status.data;
  const decided = (history.data ?? []).filter((a) => a.status !== 'pending');

  return (
    <div className="flex flex-col gap-2" data-testid="settings-section-mcp">
      <SettingRow
        label="MCP server"
        hint={
          s?.error ??
          (s?.running
            ? `Listening on ${s.url} (this Mac only)`
            : 'Off. Lets Claude and other MCP clients use Founder OS tools.')
        }
      >
        <span
          data-testid="settings-mcp-toggle"
          data-state={pref.enabled ? 'on' : 'off'}
          className="inline-flex"
        >
          <Switch
            className={TAP.switch}
            checked={pref.enabled}
            aria-label="MCP server"
            onCheckedChange={(v) => set.mutate({ key: 'mcp', value: { ...pref, enabled: v } })}
          />
        </span>
      </SettingRow>
      <SettingRow label="Port" hint="127.0.0.1 only. Default 7457.">
        <Input
          type="number"
          min={1024}
          max={65535}
          className={`w-28 ${TAP.input}`}
          data-testid="settings-mcp-port"
          value={portDraft ?? String(pref.port)}
          onChange={(e) => setPortDraft(e.target.value)}
          onBlur={() => {
            const n = Number(portDraft);
            if (portDraft == null || n === pref.port) return setPortDraft(null);
            set.mutate(
              { key: 'mcp', value: { ...pref, port: n } },
              { onError: (e) => toast(e.message, 'error'), onSettled: () => setPortDraft(null) },
            );
          }}
        />
      </SettingRow>
      {/* label above its three controls at every width (they wrap on a phone instead of widening the row) */}
      <div className="flex flex-col gap-3 rounded-lg border bg-card px-4 py-3">
        <div className="flex flex-col gap-0.5">
          <span className="text-sm">Client config</span>
          <span className="text-xs text-muted-foreground">
            Copies a ready config with the access token to the clipboard.
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            aria-label="MCP client"
            value={client}
            onChange={(e) => setClient(e.target.value as typeof client)}
            className={`w-full rounded-md border bg-surface px-2 text-xs sm:w-auto ${TAP.select}`}
          >
            {CLIENTS.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
          <Button
            size="sm"
            variant="secondary"
            className={`flex-1 sm:flex-none ${TAP.sm}`}
            data-testid="settings-mcp-copy-config"
            onClick={() =>
              copy.mutate(
                { client },
                { onSuccess: () => toast('Copied', 'success'), onError: (e) => toast(e.message, 'error') },
              )
            }
          >
            Copy client config
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className={`flex-1 sm:flex-none ${TAP.sm}`}
            data-testid="settings-mcp-regenerate-token"
            onClick={() =>
              regen.mutate(
                {},
                { onSuccess: () => toast('New token. Copy the config again into your clients.', 'info') },
              )
            }
          >
            Regenerate token
          </Button>
        </div>
      </div>
      <McpGroups status={s} />
      {s?.running && s.tools.length ? (
        <p className="px-1 text-xs break-words text-muted-foreground" data-testid="settings-mcp-local-tools">
          Local tools: {s.tools.join(', ')}
        </p>
      ) : null}
      <div className="flex flex-col gap-2 rounded-lg border bg-card px-4 py-3">
        <span className="text-sm">Waiting for approval</span>
        <p className="text-xs text-muted-foreground">
          MCP changes that touch more than 3 records, or apply a schedule, wait here. Nothing changes until
          you approve.
        </p>
        <McpApprovalCards showEmpty />
        {decided.length ? (
          <ul
            className="mt-1 flex flex-col gap-1 text-xs text-muted-foreground"
            data-testid="mcp-approval-history"
          >
            {decided.map((a) => (
              <li key={a.id} className="break-words" data-testid="mcp-approval-row" data-state={a.status}>
                {a.status} · {a.summary}
                {a.error ? ` · ${a.error}` : ''}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
