import type { McpGroup } from '@core/mcp/groups';
import { Switch } from '../../../components/ui/switch';
import { toast } from '../../../components/toast';
import { usePreference, useSetPreference } from '../../../hooks/preferences';
import { TAP } from './tap';
import type { CommandOutput } from '@shared/commands';

type Status = CommandOutput<'get_mcp_status'>;
const DEFAULT = { local: ['core', 'jobs'], remote: ['core', 'jobs'] } as {
  local: McpGroup[];
  remote: McpGroup[];
};

/** Tool groups per connection type (local = Codex / Claude on this Mac, remote = ChatGPT through the tunnel). */
export function McpGroups({ status }: { status: Status | undefined }) {
  const pref = usePreference('mcp.groups') ?? DEFAULT;
  const set = useSetPreference();
  const toggle = (conn: 'local' | 'remote', id: McpGroup, on: boolean) => {
    const next = on ? [...new Set([...pref[conn], id])] : pref[conn].filter((g) => g !== id);
    set.mutate(
      { key: 'mcp.groups', value: { ...pref, [conn]: next } },
      { onError: (e) => toast(e.message, 'error') },
    );
  };
  return (
    <div
      className="flex flex-col gap-2 rounded-lg border bg-card px-4 py-3"
      data-testid="settings-mcp-groups"
    >
      <div className="flex items-center justify-between">
        <span className="text-sm">Tool groups</span>
        <span className="flex gap-4 pr-1 text-xs text-muted-foreground sm:gap-6">
          <span className="w-10 text-center sm:w-12">Local</span>
          <span className="w-10 text-center sm:w-12">Remote</span>
        </span>
      </div>
      {(status?.groups ?? []).map((g) => (
        <div
          key={g.id}
          className="flex items-center justify-between gap-3 sm:gap-4"
          data-testid={`mcp-group-${g.id}`}
        >
          <div className="flex min-w-0 flex-col">
            <span className="text-sm">
              {g.label} <span className="text-xs text-muted-foreground">· {g.tools.length} tools</span>
            </span>
            <span className="text-xs text-muted-foreground sm:truncate" title={g.tools.join(', ')}>
              {g.description}
            </span>
          </div>
          <div className="flex shrink-0 gap-4 sm:gap-6">
            {(['local', 'remote'] as const).map((conn) => (
              <span
                key={conn}
                className="flex w-10 justify-center sm:w-12"
                data-testid={`mcp-group-${g.id}-${conn}`}
                data-state={pref[conn].includes(g.id) ? 'on' : 'off'}
              >
                <Switch
                  className={TAP.switch}
                  checked={pref[conn].includes(g.id)}
                  aria-label={`${g.label} for ${conn} connections`}
                  onCheckedChange={(v) => toggle(conn, g.id, v)}
                />
              </span>
            ))}
          </div>
        </div>
      ))}
      <p className="text-xs text-muted-foreground">
        Remote clients only get the groups switched on here and approved at sign-in. Changes apply to the next
        request.
      </p>
    </div>
  );
}
