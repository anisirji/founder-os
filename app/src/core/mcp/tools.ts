import { z } from 'zod';
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import type { CommandResult, McpCommandDef, McpLogger, RunCommand } from './types.js';

/** Commands SPEC §11 expects to be exposed. Used only for a startup warning, never as a filter. */
export const SPEC_MCP_TOOLS = [
  'create_task',
  'create_goal',
  'create_block',
  'propose_schedule',
  'apply_schedule',
  'record_checkin',
  'get_day_plan',
  'get_time_report',
  'search_history',
  'capture_text',
] as const;

const TOOL_NAME = /^[A-Za-z0-9_.-]{1,128}$/;

export interface ToolEntry {
  def: McpCommandDef;
  tool: Tool;
}

/** JSON Schema (draft 2020-12, the MCP default) for a command's input, as the client sends it. */
export function inputJsonSchema(def: McpCommandDef): Tool['inputSchema'] {
  let schema: Record<string, unknown>;
  try {
    schema = z.toJSONSchema(def.input, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
  } catch (err) {
    throw new Error(`MCP: cannot build JSON Schema for command "${def.name}": ${(err as Error).message}`, {
      cause: err,
    });
  }
  delete schema.$schema;
  if (schema.type !== 'object') {
    throw new Error(
      `MCP: command "${def.name}" input must be a z.object(...) (got JSON Schema type ${String(schema.type)})`,
    );
  }
  return schema as Tool['inputSchema'];
}

export function buildToolTable(commands: Iterable<McpCommandDef>): Map<string, ToolEntry> {
  const table = new Map<string, ToolEntry>();
  for (const def of commands) {
    if (def.exposeToMcp !== true) continue;
    if (!TOOL_NAME.test(def.name)) throw new Error(`MCP: invalid tool name "${def.name}"`);
    if (table.has(def.name)) throw new Error(`MCP: duplicate command "${def.name}"`);
    const description = def.description ?? def.input.description ?? def.name.replace(/_/g, ' ');
    const tool: Tool = {
      name: def.name,
      description,
      inputSchema: inputJsonSchema(def),
      annotations: {
        readOnlyHint: !def.mutates,
        openWorldHint: false,
        ...(def.title ? { title: def.title } : {}),
      },
      ...(def.title ? { title: def.title } : {}),
    };
    table.set(def.name, { def, tool });
  }
  return table;
}

function isCommandResult(v: unknown): v is CommandResult {
  if (typeof v !== 'object' || v === null || !('ok' in v)) return false;
  const r = v as { ok: unknown; error?: unknown };
  if (r.ok === true) return 'data' in v;
  if (r.ok === false) {
    const e = r.error as { code?: unknown; message?: unknown } | undefined;
    return typeof e?.code === 'string' && typeof e.message === 'string';
  }
  return false;
}

function errorResult(code: string, message: string, field?: string): CallToolResult {
  const error = field === undefined ? { code, message } : { code, message, field };
  return {
    isError: true,
    content: [{ type: 'text', text: `${code}: ${message}${field ? ` (field: ${field})` : ''}` }],
    structuredContent: { error },
  };
}

export interface CallDeps {
  runCommand: RunCommand;
  newBatchId: () => string;
  logger: McpLogger;
}

/**
 * Run one MCP tool call through the command bus. Each call is its own batch (one undo step) with actor 'mcp'.
 * Command failures (validation, invariant violations...) become tool errors (`isError: true`) so the model
 * can read and fix them; thrown exceptions become a generic INTERNAL_ERROR with details only in the app log.
 */
export async function callTool(entry: ToolEntry, args: unknown, deps: CallDeps): Promise<CallToolResult> {
  const name = entry.def.name;
  const batchId = deps.newBatchId();
  let result: unknown;
  try {
    result = await deps.runCommand(name, args ?? {}, { actor: 'mcp', batchId });
  } catch (err) {
    deps.logger.error('MCP tool call threw', { tool: name, batchId, error: errText(err) });
    return errorResult(
      'INTERNAL_ERROR',
      `Founder OS failed while running ${name}. Details are in the app log.`,
    );
  }
  if (!isCommandResult(result)) {
    deps.logger.error('MCP tool call returned a malformed result', { tool: name, batchId });
    return errorResult('INTERNAL_ERROR', `Founder OS returned an unexpected result for ${name}.`);
  }
  if (!result.ok) {
    deps.logger.info('MCP tool call rejected', { tool: name, batchId, code: result.error.code });
    return errorResult(result.error.code, result.error.message, result.error.field);
  }

  const payload: Record<string, unknown> = {
    data: result.data ?? null,
    batchId,
    changeCount: Array.isArray(result.changes) ? result.changes.length : 0,
  };
  if (result.undoToken) payload.undoToken = result.undoToken;

  let text: string;
  let structured: Record<string, unknown>;
  try {
    text = JSON.stringify(payload, null, 2);
    // Normalise (Dates → ISO strings, drop undefined) so structuredContent equals the text block.
    structured = JSON.parse(text) as Record<string, unknown>;
  } catch (err) {
    deps.logger.error('MCP tool result is not JSON-serialisable', {
      tool: name,
      batchId,
      error: errText(err),
    });
    return errorResult('INTERNAL_ERROR', `Founder OS could not serialise the result of ${name}.`);
  }
  deps.logger.info('MCP tool call ok', { tool: name, batchId, changeCount: payload.changeCount });
  return { content: [{ type: 'text', text }], structuredContent: structured };
}

export function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
