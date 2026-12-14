import type { z } from 'zod';
import type { Db } from '../db/client';
import type { Actor, Change } from '@shared/result';
import type { CommandName, CommandInput, CommandOutput } from '@shared/commands';
import type { Recorder } from './recorder';
import type { AniEventName, AniEvents } from '@shared/events';

export type { Actor, Change };

export type ConfirmPolicy = 'never' | 'ai_only' | 'always';

export interface Ctx extends Recorder {
  /** Drizzle handle. Inside a mutating command this is the open transaction. */
  db: Db;
  /** Command start time (fixed for the whole command / batch). */
  now: Date;
  /** `now` as a UTC ISO string. */
  nowIso: string;
  actor: Actor;
  /** Groups every change of this command (and nested commands) for undo. */
  batchId: string;
  /** Name of the top-level command being run. */
  command: string;
  /** Changes recorded so far in this batch. */
  changes: Change[];
  /** Run another command inside the same transaction and batch (input is validated). */
  run<K extends CommandName>(name: K, input: CommandInput<K>): CommandOutput<K>;
  /** Queue a persistent background job in the same transaction (see src/core/jobs). */
  enqueueJob(type: string, payload: unknown, opts?: { runAfter?: Date }): string;
  /** Side effect to run only after the transaction commits (tray, notifications, windows…). */
  afterCommit(fn: () => void): void;
  /** Emit a main→renderer event after commit (db:changed is emitted automatically). */
  emit<E extends AniEventName>(event: E, payload: AniEvents[E]): void;
}

export interface CommandDef<
  N extends string = string,
  I extends z.ZodType = z.ZodType,
  O extends z.ZodType = z.ZodType,
> {
  /** snake_case; MUST equal the file name (`<name>.cmd.ts`). */
  name: N;
  /** One sentence; becomes the AI tool / MCP tool description. */
  description: string;
  input: I;
  output: O;
  /** true → runs synchronously inside one DB transaction, writes change_log, emits db:changed. */
  mutates: boolean;
  /** Preview requirement for non-user actors (default 'never'). See CONVENTIONS.md. */
  confirm?: ConfirmPolicy;
  /** Offer as an MCP tool (default false). */
  exposeToMcp?: boolean;
  /**
   * MCP tool group (e.g. 'jobs'): the MCP layer can offer whole groups of commands as tools
   * (DECISIONS §29: every jobs command is an MCP tool). Additive; `exposeToMcp` still works on its own.
   */
  mcpGroup?: string;
  /** Offer as an AI tool (default true). Set false for secrets / dangerous system commands. */
  exposeToAi?: boolean;
  /**
   * Mutating commands: must be synchronous (better-sqlite3 transactions cannot span awaits).
   * Read-only commands may be async.
   */
  run(ctx: Ctx, input: z.output<I>): z.input<O> | Promise<z.input<O>>;
}

export type AnyCommand = CommandDef<string, z.ZodType, z.ZodType>;

/** Identity helper that keeps literal types for the CommandMap augmentation. */
export function defineCommand<const N extends string, I extends z.ZodType, O extends z.ZodType>(
  def: CommandDef<N, I, O>,
): CommandDef<N, I, O> {
  return def;
}

/** Throw from `run` to abort (and roll back) with a structured error. */
export class CommandError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly field?: string,
  ) {
    super(message);
    this.name = 'CommandError';
  }
}

export interface RunOptions {
  actor?: Actor;
  /** Caller already showed a preview and the user confirmed (for `confirm` policies). */
  confirmed?: boolean;
  /** Override the clock (tests, imports). */
  now?: Date;
  /**
   * Join an existing undo batch instead of starting a new one. Used by the AI tool executor (one batch per
   * AI turn) and the MCP server, so several separate command runs undo as one step.
   */
  batchId?: string;
}
