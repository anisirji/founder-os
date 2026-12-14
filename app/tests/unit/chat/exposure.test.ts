import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverCommands } from '@core/bus/registry';
import { buildToolSpecs } from '@core/ai/tools/commands';
import { AI_HIDDEN } from '@core/chat/exposure';

/**
 * DECISIONS §24 "the AI can do everything the UI can". Every command must state `exposeToAi` explicitly, and
 * every hidden command needs a reason in AI_HIDDEN, so a new user-facing command cannot be forgotten.
 */
const commands = discoverCommands();
const files = import.meta.glob('../../../src/core/commands/*/*.cmd.ts', { query: '?raw', import: 'default' });

describe('AI tool exposure audit', () => {
  it('every command file sets exposeToAi explicitly', async () => {
    const missing: string[] = [];
    for (const [path, load] of Object.entries(files)) {
      const src = (await load()) as string;
      if (!/^\s+exposeToAi: (true|false),$/m.test(src)) missing.push(path.split('/').pop()!);
    }
    expect(missing, 'add `exposeToAi: true` (or false + an AI_HIDDEN reason)').toEqual([]);
    expect(Object.keys(files).length).toBe(commands.length);
  });

  it('hidden ⇔ listed in AI_HIDDEN with a reason', () => {
    const hidden = commands
      .filter((c) => c.exposeToAi === false)
      .map((c) => c.name)
      .sort();
    expect(hidden).toEqual(Object.keys(AI_HIDDEN).sort());
  });

  it('backup / restore / import apply / secrets are never AI tools', () => {
    const tools = new Set(buildToolSpecs(commands).map((t) => t.name));
    for (const n of [
      'backup_now',
      'restore_backup',
      'import_anios',
      'apply_import',
      'export_anios',
      'set_secret',
      'delete_secret',
      'get_secret_status',
      'regenerate_mcp_token',
      'undo',
      'chat_send',
    ])
      expect(tools.has(n), n).toBe(false);
    for (const reason of ['settings'] as const)
      for (const [n, r] of Object.entries(AI_HIDDEN)) if (r === reason) expect(tools.has(n)).toBe(false);
  });

  it('user-facing commands and the client UI tools are AI tools', () => {
    const tools = new Set(buildToolSpecs(commands).map((t) => t.name));
    for (const n of [
      'create_task',
      'complete_task',
      'create_goal',
      'log_goal_progress',
      'create_block',
      'propose_schedule',
      'apply_schedule',
      'start_session',
      'pause_session',
      'create_job_application',
      'create_lead',
      'capture_text',
      'accept_extraction',
      'get_time_report',
      'search_history',
      'record_checkin',
      'fill_from_template',
      'set_project_status',
      'navigate',
      'open_quick_checkin',
      'start_voice_capture',
    ])
      expect(tools.has(n), n).toBe(true);
  });

  it('the exposure list is documented next to the code', () => {
    const src = readFileSync(resolve(__dirname, '../../../src/core/chat/exposure.ts'), 'utf8');
    expect(src).toContain('DECISIONS §24');
  });
});
