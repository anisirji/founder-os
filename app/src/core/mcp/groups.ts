/**
 * MCP tool groups (replaces the fixed SPEC §11 tool set). The owner enables groups per connection type in
 * Settings → MCP (`mcp.groups`: local = Codex/Claude over 127.0.0.1, remote = ChatGPT through the tunnel).
 *
 * - core:     the SPEC §11 tools (exactly those that exist in this build).
 * - jobs:     every command that declares `mcpGroup: 'jobs'` (the job-search workspace, DECISIONS §29), plus the
 *             setup guide reader. The flag is read structurally so any command file can opt in.
 * - extended: optional planning + tracking extras (list/update tasks and goals, sessions, trackers...), plus any
 *             command with `mcpGroup: 'extended'`.
 *
 * A command can never become an MCP tool if it is in NEVER_MCP (secrets, backups, MCP/OAuth administration):
 * an MCP client must not be able to approve its own requests, read secrets or widen its own access.
 */
import { SPEC_MCP_TOOLS } from './tools';

export const MCP_GROUPS = ['core', 'jobs', 'extended'] as const;
export type McpGroup = (typeof MCP_GROUPS)[number];
export type McpConnection = 'local' | 'remote';

export const MCP_GROUP_INFO: Record<McpGroup, { label: string; description: string; scope: string }> = {
  core: {
    label: 'Core',
    description: 'Tasks, goals, blocks, schedule, check-ins, day plan, time report, history search, capture.',
    scope: 'tools:core',
  },
  jobs: {
    label: 'Jobs',
    description:
      'Job-search workspace: briefing, opportunities, applications, documents, conversations, setup steps.',
    scope: 'tools:jobs',
  },
  extended: {
    label: 'Planning + tracking (extended)',
    description:
      'Extra planning and tracking tools: list and update tasks and goals, sessions, trackers, reviews.',
    scope: 'tools:extended',
  },
};

/**
 * Read-only tools every authenticated client gets with ANY group (DECISIONS §36): `get_server_info` lets Codex
 * check the connection (app version, hostname, its own tool groups, time zone).
 */
export const ALWAYS_MCP_TOOLS = ['get_server_info'] as const;

/** Commands in the jobs group regardless of their own flag (owned by the MCP domain). */
export const JOBS_EXTRA = ['get_setup_guide'] as const;

/** Curated planning + tracking extras (only those that exist in the registry are used). */
export const EXTENDED_TOOLS = [
  'list_tasks',
  'update_task',
  'complete_task',
  'reopen_task',
  'park_task',
  'drop_task',
  'get_next_action',
  'list_goals',
  'get_goal',
  'update_goal',
  'log_goal_progress',
  'list_projects',
  'get_focus_status',
  'update_block',
  'move_block',
  'delete_block',
  'reschedule_block',
  'get_today',
  'get_current_session',
  'start_session',
  'pause_session',
  'resume_session',
  'stop_session',
  'switch_task',
  'list_activity',
  'record_activity',
  'get_pending_checkin',
  'skip_checkin',
  'get_week_review',
  'get_goal_report',
  'get_record',
  'list_inbox',
  'get_inbox_item',
  'list_job_applications',
  'create_job_application',
  'update_job_application',
  'list_leads',
  'create_lead',
  'update_lead',
  'list_day_templates',
  'fill_from_template',
] as const;

/** Never MCP tools, whatever flag or group they carry. */
export const NEVER_MCP = new Set<string>([
  'set_secret',
  'delete_secret',
  'get_secret_status',
  'set_preference',
  'undo',
  'backup_now',
  'restore_backup',
  'list_backups',
  'import_anios',
  'apply_import',
  'seed_import',
  'apply_seed_extras',
  'export_anios',
  'regenerate_mcp_token',
  'copy_mcp_client_config',
  'create_mcp_approval',
  'decide_mcp_approval',
  'mark_mcp_approval',
  'list_mcp_approvals',
  'get_mcp_status',
  'install_cloudflared',
  'list_mcp_oauth_requests',
  'decide_mcp_oauth_request',
  'list_mcp_oauth_clients',
  'revoke_mcp_oauth_client',
  'list_mcp_remote_audit',
  'copy_setup_guide_item',
  'create_mcp_access_token',
  'list_mcp_access_tokens',
  'revoke_mcp_access_token',
]);

export const DEFAULT_GROUPS: Record<McpConnection, McpGroup[]> = {
  local: ['core', 'jobs'],
  remote: ['core', 'jobs'],
};

export function scopeForGroup(g: McpGroup): string {
  return MCP_GROUP_INFO[g].scope;
}

export function groupForScope(scope: string): McpGroup | null {
  return MCP_GROUPS.find((g) => MCP_GROUP_INFO[g].scope === scope) ?? null;
}

/** The group(s) a command declares with `mcpGroup` (string or string[]); unknown values are ignored. */
export function declaredGroups(cmd: { mcpGroup?: unknown }): McpGroup[] {
  const raw = cmd.mcpGroup;
  const list = Array.isArray(raw) ? raw : raw === undefined || raw === null ? [] : [raw];
  return list.filter(
    (g): g is McpGroup => typeof g === 'string' && (MCP_GROUPS as readonly string[]).includes(g),
  );
}

/** Map every group to the command names it contains (only names present in `commands`). */
export function groupMembers(
  commands: Iterable<{ name: string; mcpGroup?: unknown }>,
): Record<McpGroup, string[]> {
  const out: Record<McpGroup, Set<string>> = { core: new Set(), jobs: new Set(), extended: new Set() };
  const core = new Set<string>(SPEC_MCP_TOOLS);
  const jobsExtra = new Set<string>(JOBS_EXTRA);
  const extended = new Set<string>(EXTENDED_TOOLS);
  const always = new Set<string>(ALWAYS_MCP_TOOLS);
  for (const c of commands) {
    if (NEVER_MCP.has(c.name)) continue;
    if (always.has(c.name)) for (const g of MCP_GROUPS) out[g].add(c.name);
    if (core.has(c.name)) out.core.add(c.name);
    if (jobsExtra.has(c.name)) out.jobs.add(c.name);
    if (extended.has(c.name)) out.extended.add(c.name);
    for (const g of declaredGroups(c)) out[g].add(c.name);
  }
  return { core: [...out.core], jobs: [...out.jobs], extended: [...out.extended] };
}

/** Tool names allowed for a set of enabled groups. */
export function toolsForGroups(members: Record<McpGroup, string[]>, groups: Iterable<McpGroup>): Set<string> {
  const s = new Set<string>();
  for (const g of groups) for (const n of members[g] ?? []) s.add(n);
  return s;
}
