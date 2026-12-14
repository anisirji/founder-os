import { z } from 'zod';
import type { CommandName, CommandInput, CommandOutput } from '@shared/commands';
import type { Change, CommandResult } from '@shared/result';
import type { Db } from '../db/client';
import { changeLog } from '../db/schema';
import { newId, toIso } from '../db/ids';
import type { EventHub } from '../events';
import { enqueueJob } from '../jobs/queue';
import { createRecorder } from './recorder';
import { buildRegistry, discoverCommands } from './registry';
import { CommandError, type Actor, type AnyCommand, type Ctx, type RunOptions } from './types';

export interface CommandInfo {
  name: string;
  description: string;
  mutates: boolean;
  confirm: 'never' | 'ai_only' | 'always';
  exposeToMcp: boolean;
  exposeToAi: boolean;
  inputSchema: unknown;
  outputSchema: unknown;
}

export interface CommandBus {
  /** Validate → run (in a transaction if mutating) → change_log → db:changed. Never throws. */
  run<K extends CommandName>(
    name: K,
    input: CommandInput<K>,
    opts?: RunOptions,
  ): Promise<CommandResult<CommandOutput<K>>>;
  /** Untyped variant for dynamic callers (IPC, AI tools, MCP, importer). */
  runRaw(name: string, input: unknown, opts?: RunOptions): Promise<CommandResult<unknown>>;
  has(name: string): boolean;
  get(name: string): AnyCommand | undefined;
  /** Catalog with JSON Schemas — basis for AI tools and MCP tools. */
  list(): CommandInfo[];
}

export interface CreateBusOptions {
  db: Db;
  events?: EventHub;
  /** Defaults to auto-discovered commands. Tests may pass extra commands. */
  commands?: AnyCommand[];
  clock?: () => Date;
  log?: (msg: string, err?: unknown) => void;
}

const isThenable = (v: unknown): v is PromiseLike<unknown> =>
  !!v && typeof (v as { then?: unknown }).then === 'function';

export function createBus(opts: CreateBusOptions): CommandBus {
  const registry = buildRegistry(opts.commands ?? discoverCommands());
  const clock = opts.clock ?? (() => new Date());
  const log = opts.log ?? ((msg, err) => console.error(`[bus] ${msg}`, err ?? ''));
  const { db } = opts;

  function parseOrThrow(schema: z.ZodType, value: unknown, code: string): unknown {
    const res = schema.safeParse(value);
    if (res.success) return res.data;
    const issue = res.error.issues[0];
    const field = issue?.path.length ? issue.path.join('.') : undefined;
    throw new CommandError(code, issue ? `${field ? field + ': ' : ''}${issue.message}` : 'Invalid', field);
  }

  function makeCtx(base: {
    db: Db;
    now: Date;
    actor: Actor;
    batchId: string;
    command: string;
    changes: Change[];
    after: (() => void)[];
    mutating: boolean;
  }): Ctx {
    const nowIso = toIso(base.now);
    const recorder = createRecorder(
      () => base.db,
      () => nowIso,
      base.changes,
    );
    const readOnlyGuard = <T extends object>(r: T): T =>
      base.mutating
        ? r
        : (new Proxy(r, {
            get(target, prop) {
              const v = (target as Record<string | symbol, unknown>)[prop];
              if (typeof v === 'function' && prop !== 'getOrThrow')
                return () => {
                  throw new CommandError('read_only', `${base.command} is read-only (mutates: false)`);
                };
              return v;
            },
          }) as T);
    const ctx: Ctx = {
      ...readOnlyGuard(recorder),
      db: base.db,
      now: base.now,
      nowIso,
      actor: base.actor,
      batchId: base.batchId,
      command: base.command,
      changes: base.changes,
      run(name, input) {
        const cmd = registry.get(name);
        if (!cmd) throw new CommandError('unknown_command', `Unknown command: ${name}`);
        if (cmd.mutates && !base.mutating)
          throw new CommandError('read_only', `${base.command} cannot run mutating ${name}`);
        const parsed = parseOrThrow(cmd.input, input, 'validation_error');
        const out = cmd.run(ctx, parsed);
        if (isThenable(out)) throw new CommandError('internal', `${name} is async and cannot be nested`);
        return parseOrThrow(cmd.output, out, 'invalid_output') as never;
      },
      enqueueJob(type, payload, o) {
        if (!base.mutating) throw new CommandError('read_only', `${base.command} cannot enqueue jobs`);
        const id = enqueueJob(base.db, { type, payload, runAfter: o?.runAfter, now: base.now });
        base.after.push(() => opts.events?.emit('jobs:updated', { id, type, status: 'queued' }));
        return id;
      },
      afterCommit(fn) {
        base.after.push(fn);
      },
      emit(event, payload) {
        base.after.push(() => opts.events?.emit(event, payload));
      },
    };
    return ctx;
  }

  function writeChangeLog(
    tx: Db,
    batchId: string,
    actor: Actor,
    command: string,
    changes: Change[],
    at: string,
  ) {
    for (const c of changes) {
      tx.insert(changeLog)
        .values({
          id: newId(),
          createdAt: at,
          updatedAt: at,
          batchId,
          actor,
          command,
          entity: c.entity,
          entityId: c.entityId,
          before: c.before,
          after: c.after,
          at,
        })
        .run();
    }
  }

  function toError(err: unknown, name: string): CommandResult<never> {
    if (err instanceof CommandError) {
      return {
        ok: false,
        error: { code: err.code, message: err.message, ...(err.field ? { field: err.field } : {}) },
      };
    }
    const code = (err as { code?: string })?.code;
    if (typeof code === 'string' && code.startsWith('SQLITE_CONSTRAINT')) {
      const mapped = code === 'SQLITE_CONSTRAINT_FOREIGNKEY' ? 'invalid_reference' : 'conflict';
      return { ok: false, error: { code: mapped, message: (err as Error).message } };
    }
    log(`command ${name} failed`, err);
    return {
      ok: false,
      error: { code: 'internal', message: err instanceof Error ? err.message : String(err) },
    };
  }

  async function runRaw(
    name: string,
    rawInput: unknown,
    o: RunOptions = {},
  ): Promise<CommandResult<unknown>> {
    const cmd = registry.get(name);
    if (!cmd) return { ok: false, error: { code: 'unknown_command', message: `Unknown command: ${name}` } };
    const actor = o.actor ?? 'user';
    const confirm = cmd.confirm ?? 'never';
    const needsConfirm =
      !o.confirmed &&
      ((confirm === 'always' && (actor === 'ai' || actor === 'mcp')) ||
        (confirm === 'ai_only' && actor === 'ai'));
    if (needsConfirm)
      return {
        ok: false,
        error: {
          code: 'confirmation_required',
          message: `${name} needs a preview and user confirmation first`,
        },
      };

    const now = o.now ?? clock();
    const batchId = o.batchId ?? newId(now.getTime());
    const changes: Change[] = [];
    const after: (() => void)[] = [];
    try {
      const input = parseOrThrow(cmd.input, rawInput ?? {}, 'validation_error');
      let data: unknown;
      if (!cmd.mutates) {
        const ctx = makeCtx({ db, now, actor, batchId, command: name, changes, after, mutating: false });
        data = parseOrThrow(cmd.output, await cmd.run(ctx, input), 'invalid_output');
      } else {
        data = db.transaction((tx) => {
          const ctx = makeCtx({
            db: tx as Db,
            now,
            actor,
            batchId,
            command: name,
            changes,
            after,
            mutating: true,
          });
          const out = cmd.run(ctx, input);
          if (isThenable(out))
            throw new CommandError(
              'internal',
              `Mutating command ${name} must be synchronous (returned a Promise)`,
            );
          const parsed = parseOrThrow(cmd.output, out, 'invalid_output');
          writeChangeLog(tx as Db, batchId, actor, name, changes, toIso(now));
          return parsed;
        });
      }
      for (const fn of after) {
        try {
          fn();
        } catch (e) {
          log(`afterCommit hook of ${name} failed`, e);
        }
      }
      if (changes.length) {
        opts.events?.emit('db:changed', {
          batchId,
          command: name,
          actor,
          entities: [...new Set(changes.map((c) => c.entity))],
          changeCount: changes.length,
        });
      }
      return { ok: true, data, changes, ...(changes.length ? { undoToken: batchId } : {}) };
    } catch (err) {
      return toError(err, name);
    }
  }

  return {
    run: runRaw as CommandBus['run'],
    runRaw,
    has: (name) => registry.has(name),
    get: (name) => registry.get(name),
    list: () =>
      [...registry.values()].map((c) => ({
        name: c.name,
        description: c.description,
        mutates: c.mutates,
        confirm: c.confirm ?? 'never',
        exposeToMcp: c.exposeToMcp ?? false,
        exposeToAi: c.exposeToAi ?? true,
        inputSchema: safeJsonSchema(c.input),
        outputSchema: safeJsonSchema(c.output),
      })),
  };
}

function safeJsonSchema(schema: z.ZodType): unknown {
  try {
    return z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
  } catch {
    return {};
  }
}
