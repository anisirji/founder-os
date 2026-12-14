/**
 * Thin adapter between the import/export module (this folder, moved unchanged from worktree/importexport)
 * and the app's command bus.
 *
 * The importer is synchronous and expects to run inside one transaction with one batch id. In the app
 * that is a mutating command (`import_anios`, owned by the reports/import domain), so the deps are built
 * from that command's `ctx`:
 *
 *   run(ctx, input) {
 *     const deps = importerDepsFromCtx(ctx, { storeAttachment, removeStoredAttachment });
 *     const prepared = prepareImport({ data: input.text, fileName: input.fileName }, deps);
 *     if (!prepared.ok) throw new CommandError('validation_error', prepared.errors[0]!.message, prepared.errors[0]!.path);
 *     const result = applyImport(prepared.plan, deps);
 *     if (result.status === 'failed') throw new CommandError(result.error.code, result.error.message, result.error.path);
 *     return result;
 *   }
 *
 * Differences bridged here:
 * - Nested commands run through `ctx.run` (same transaction, same batch → one ⌘Z undoes the import) and
 *   `ctx.run` throws, while the importer wants a `CommandResult`-like value.
 * - The importer emits SPEC snake_case inputs (`project_id`, `due_at`, `source_import_id`); app commands
 *   take camelCase, so keys are camelized on the way in and error `field`s snake-cased on the way out.
 * - `imports` rows and lookups use the app's Drizzle tables; writes go through the recorder (`ctx.insert`).
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { CommandInput, CommandName } from '@shared/commands';
import { camelizeKeys, snakeField } from '../adapters/case';
import type { Ctx } from '../bus/types';
import { activityIntervals, goals, imports, inboxItems, projects, tasks } from '../db/schema';
import type { ImporterDeps } from './importer';

type Optional = Pick<ImporterDeps, 'storeAttachment' | 'removeStoredAttachment' | 'newProjectArea'>;

export function importerDepsFromCtx(ctx: Ctx, opts: Optional = {}): ImporterDeps {
  const live = <T extends typeof projects | typeof goals | typeof tasks>(t: T) => isNull(t.deletedAt);
  return {
    runCommand(name, input) {
      try {
        const camel = camelizeKeys<Record<string, unknown>>(input);
        // record_checkin (tracking domain) names the answer `kind`; the file format calls it response_kind.
        if (name === 'record_checkin' && camel.kind === undefined && camel.responseKind !== undefined)
          camel.kind = camel.responseKind;
        const data = ctx.run(name as CommandName, camel as CommandInput<CommandName>);
        return { ok: true, data };
      } catch (e) {
        const err = e as { code?: unknown; message?: unknown; field?: string };
        return {
          ok: false,
          error: {
            code: typeof err.code === 'string' ? err.code : 'internal',
            message: typeof err.message === 'string' ? err.message : String(e),
            ...(err.field ? { field: snakeField(err.field)! } : {}),
          },
        };
      }
    },
    // Already inside the bus transaction of the calling command.
    transaction: (fn) => fn(),
    newId: () => ctx.batchId,
    now: () => ctx.now,
    hasImport: (importId) =>
      !!ctx.db.select({ id: imports.id }).from(imports).where(eq(imports.importId, importId)).get(),
    recordImport(r) {
      ctx.insert(imports, {
        importId: r.import_id,
        fileName: r.file_name,
        appliedAt: r.applied_at,
        summary: { ...r.summary, batch_id: r.batch_id },
      });
    },
    findProjectByName: (name) =>
      ctx.db
        .select({ id: projects.id, name: projects.name })
        .from(projects)
        .where(and(live(projects), sql`lower(${projects.name}) = lower(${name})`))
        .get(),
    findGoalByTitle: (title) =>
      ctx.db
        .select({ id: goals.id, title: goals.title })
        .from(goals)
        .where(and(live(goals), sql`lower(${goals.title}) = lower(${title})`))
        .get(),
    entityExists(kind, id) {
      const has = (t: typeof tasks | typeof goals | typeof inboxItems | typeof activityIntervals) =>
        !!ctx.db
          .select({ id: t.id })
          .from(t)
          .where(and(eq(t.id, id), isNull(t.deletedAt)))
          .get();
      if (kind === 'task') return has(tasks);
      if (kind === 'goal') return has(goals);
      // goal_progress.evidence_ref: a task, inbox item or activity interval
      return has(tasks) || has(inboxItems) || has(activityIntervals);
    },
    // DECISIONS §23: unknown projects are auto-created as business, with a preview warning.
    newProjectArea: 'business',
    ...opts,
  };
}
