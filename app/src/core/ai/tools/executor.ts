import { defaultId } from '../providers/shared.js';
import type { NeedsConfirmation, ToolCall, ToolHandler, ToolOutcome } from '../types.js';
import type { CommandDef } from './commands.js';
import { NEVER_AI_COMMANDS } from './commands.js';

/** SPEC §2.2 CommandResult. */
export type CommandResult<O = unknown> =
  | { ok: true; data: O; changes?: unknown[]; undoToken?: string }
  | { ok: false; error: { code: string; message: string; field?: string } };

export type Actor = 'user' | 'ai' | 'mcp' | 'import' | 'system';

/** Injected: the app's command bus. */
export type RunCommand = (
  name: string,
  input: unknown,
  ctx: { actor: Actor; batchId: string },
) => Promise<CommandResult>;

export interface ToolExecutorOptions {
  commands: Iterable<CommandDef>;
  runCommand: RunCommand;
  /** One batch per AI turn → one undo reverts the whole turn. */
  batchId: string;
  /** Bulk threshold: a mutating call touching more than this many entities needs confirmation. Default 3. */
  maxEntitiesWithoutConfirm?: number;
  /** Commands that always need confirmation when called by the AI. Default ['apply_schedule']. */
  alwaysConfirm?: string[];
  /** Override entity counting for a command input. */
  countEntities?: (name: string, input: unknown) => number;
  /** Optional dry-run to attach a diff to the preview (e.g. run propose_schedule). Must not write. */
  preview?: (name: string, input: unknown) => Promise<unknown>;
  /** Cap on the JSON returned to the model. Default 16k chars. */
  maxResultChars?: number;
  newId?: () => string;
}

export interface ToolExecutor {
  handle: ToolHandler;
  /** Previews created during this turn, awaiting the user's Apply. */
  pending(): NeedsConfirmation[];
  /** User clicked Apply: run the gated command now (actor 'ai', same batch, so one undo). */
  approve(confirmationId: string): Promise<CommandResult>;
  /** User clicked Discard. */
  discard(confirmationId: string): boolean;
}

/** Default entity count: the longest top-level array in the input (min 1). */
export function defaultCountEntities(input: unknown): number {
  if (Array.isArray(input)) return Math.max(1, input.length);
  if (typeof input !== 'object' || input === null) return 1;
  let max = 1;
  for (const v of Object.values(input)) if (Array.isArray(v)) max = Math.max(max, v.length);
  return max;
}

function json(v: unknown, max: number): string {
  const s = JSON.stringify(v ?? null);
  if (s.length <= max) return s;
  return JSON.stringify({
    truncated: true,
    note: `Result was ${s.length} chars; narrow the query.`,
    head: s.slice(0, max - 200),
  });
}

export function createToolExecutor(opts: ToolExecutorOptions): ToolExecutor {
  const byName = new Map<string, CommandDef>();
  for (const c of opts.commands) byName.set(c.name, c);
  const limit = opts.maxEntitiesWithoutConfirm ?? 3;
  const always = new Set(opts.alwaysConfirm ?? ['apply_schedule']);
  const maxChars = opts.maxResultChars ?? 16_000;
  const newId = opts.newId ?? defaultId;
  const pendingMap = new Map<string, NeedsConfirmation>();

  function gateReason(cmd: CommandDef, input: unknown, count: number): string | null {
    if (always.has(cmd.name)) return `${cmd.name} is a bulk change and always needs the user's approval.`;
    if (cmd.confirm === 'always' || cmd.confirm === 'ai_only')
      return `${cmd.name} needs the user's approval when requested by the AI.`;
    if (cmd.mutates && count > limit)
      return `This change touches ${count} items (more than ${limit}); the user must approve the preview.`;
    return null;
  }

  async function handle(call: ToolCall): Promise<ToolOutcome> {
    const cmd = byName.get(call.name);
    if (!cmd || cmd.exposeToAi === false || NEVER_AI_COMMANDS.has(call.name)) {
      return {
        content: json({ error: { code: 'unknown_tool', message: `No such tool: ${call.name}` } }, maxChars),
        isError: true,
      };
    }
    const parsed = cmd.input.safeParse(call.input);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .slice(0, 10)
        .map((i) => ({ path: i.path.join('.'), message: i.message }));
      return {
        content: json(
          { error: { code: 'invalid_input', message: 'Input failed validation; fix and retry.', issues } },
          maxChars,
        ),
        isError: true,
      };
    }
    const input = parsed.data;
    const count = opts.countEntities ? opts.countEntities(cmd.name, input) : defaultCountEntities(input);
    const reason = gateReason(cmd, input, count);

    if (reason) {
      let preview: unknown;
      if (opts.preview) {
        try {
          preview = await opts.preview(cmd.name, input);
        } catch (e) {
          preview = { error: (e as Error).message };
        }
      }
      const nc: NeedsConfirmation = {
        status: 'needs_confirmation',
        confirmation_id: newId(),
        command: cmd.name,
        input,
        entity_count: count,
        reason,
        ...(preview !== undefined ? { preview } : {}),
      };
      pendingMap.set(nc.confirmation_id, nc);
      const forModel = {
        status: 'needs_confirmation',
        message:
          'Not applied yet. A preview is shown to the user with Apply / Discard. Tell the user what will change; do not call this again.',
        reason,
        entity_count: count,
        ...(preview !== undefined ? { preview } : {}),
      };
      return { content: json(forModel, maxChars), isError: false, needsConfirmation: nc };
    }

    try {
      const res = await opts.runCommand(cmd.name, input, { actor: 'ai', batchId: opts.batchId });
      if (!res.ok) return { content: json({ error: res.error }, maxChars), isError: true };
      return { content: json({ ok: true, data: res.data }, maxChars), isError: false, data: res.data };
    } catch (e) {
      return {
        content: json({ error: { code: 'command_failed', message: (e as Error).message } }, maxChars),
        isError: true,
      };
    }
  }

  return {
    handle,
    pending: () => [...pendingMap.values()],
    async approve(id) {
      const nc = pendingMap.get(id);
      if (!nc) return { ok: false, error: { code: 'not_found', message: 'This preview has expired.' } };
      pendingMap.delete(id);
      return opts.runCommand(nc.command, nc.input, { actor: 'ai', batchId: opts.batchId });
    },
    discard(id) {
      return pendingMap.delete(id);
    },
  };
}
