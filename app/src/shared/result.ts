/** Shapes shared by main and renderer. Type-only / plain data; safe to import anywhere. */

export type Actor = 'user' | 'ai' | 'mcp' | 'import' | 'system';

export type ChangeOp = 'insert' | 'update' | 'delete';

export interface Change {
  /** SQL table name, e.g. "tasks" */
  entity: string;
  entityId: string;
  op: ChangeOp;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

export interface CommandErrorShape {
  /** machine-readable: validation_error | not_found | conflict | unknown_command | confirmation_required | internal | … */
  code: string;
  message: string;
  /** dotted path of the offending input field, for validation errors */
  field?: string;
}

export type CommandResult<O> =
  { ok: true; data: O; changes: Change[]; undoToken?: string } | { ok: false; error: CommandErrorShape };
