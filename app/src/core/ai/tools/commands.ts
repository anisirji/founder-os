import type { z } from 'zod';
import { toProviderSchema, type JsonSchema } from '../schema/jsonSchema.js';
import type { ToolSpec } from '../types.js';

/**
 * The subset of the app's Command contract (SPEC §2.2) the AI layer needs.
 * The app's full `Command` objects satisfy this structurally.
 */
export interface CommandDef {
  name: string;
  description: string;
  input: z.ZodType;
  mutates: boolean;
  confirm?: 'never' | 'ai_only' | 'always';
  exposeToMcp?: boolean;
  /** Set false to hide a command from the AI (e.g. restore_backup). Default true. */
  exposeToAi?: boolean;
}

/** Commands the AI must never call, whatever the registry says (SPEC §6.4). */
export const NEVER_AI_COMMANDS = new Set([
  'restore_backup',
  'import_anios',
  'export_anios',
  'backup_now',
  'undo',
]);

export interface ToolSelection {
  /** Only these command names (in this order). */
  include?: string[];
  /** Drop mutating commands (read-only assistant). */
  readOnly?: boolean;
}

/**
 * Registry → provider-neutral tool specs. Order is deterministic (sorted by name unless
 * `include` gives an order) so the tool block stays byte-stable for prompt caching.
 */
export function buildToolSpecs(commands: Iterable<CommandDef>, sel: ToolSelection = {}): ToolSpec[] {
  const byName = new Map<string, CommandDef>();
  for (const c of commands) byName.set(c.name, c);
  const names = sel.include ?? [...byName.keys()].sort();
  const out: ToolSpec[] = [];
  for (const name of names) {
    const c = byName.get(name);
    if (!c) continue;
    if (c.exposeToAi === false || NEVER_AI_COMMANDS.has(c.name)) continue;
    if (sel.readOnly && c.mutates) continue;
    out.push({ name: c.name, description: describe(c), input: c.input });
  }
  return out;
}

function describe(c: CommandDef): string {
  const tags: string[] = [];
  if (!c.mutates) tags.push('Read-only.');
  else tags.push('Writes data (undoable).');
  if (c.name === 'apply_schedule' || c.confirm === 'always' || c.confirm === 'ai_only') {
    tags.push('Returns a preview the user must approve; it is not applied immediately.');
  }
  return `${c.description.trim()} ${tags.join(' ')}`.trim();
}

/** Provider wire formats, exposed for MCP/debugging and tests. */
export function toAnthropicToolDefs(
  specs: ToolSpec[],
): Array<{ name: string; description: string; input_schema: JsonSchema }> {
  return specs.map((s) => ({
    name: s.name,
    description: s.description,
    input_schema: toProviderSchema(s.input, 'anthropic-tool').schema,
  }));
}

export function toOpenAIToolDefs(
  specs: ToolSpec[],
): Array<{ type: 'function'; name: string; description: string; parameters: JsonSchema; strict: boolean }> {
  return specs.map((s) => {
    const strict = toProviderSchema(s.input, 'openai-strict');
    return {
      type: 'function' as const,
      name: s.name,
      description: s.description,
      parameters: strict.strictCompatible ? strict.schema : toProviderSchema(s.input, 'openai-loose').schema,
      strict: strict.strictCompatible,
    };
  });
}
