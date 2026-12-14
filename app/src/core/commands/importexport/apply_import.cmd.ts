import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { applyImport, prepareImport } from '../../importexport';
import { importerDepsFromCtx } from '../../importexport/appAdapter';
import { attachmentStore } from '../../importexport/attachments';
import { importSourceInput, toImportSource } from '../../importexport/source';

/**
 * Applies an .anios.json file in ONE transaction and ONE undo batch (all-or-nothing, idempotent by import_id).
 * Normally reached through `import_anios`, which runs it as actor `import`.
 */
const command = defineCommand({
  name: 'apply_import',
  description: 'Apply an .anios.json import (internal; use import_anios).',
  input: importSourceInput,
  output: z.object({
    status: z.enum(['applied', 'already_imported']),
    import_id: z.string(),
    summary: z.string(),
    counts: z.record(z.string(), z.number()),
    created: z.number(),
  }),
  mutates: true,
  exposeToAi: false,
  run(ctx, input) {
    const deps = { ...importerDepsFromCtx(ctx), ...attachmentStore(ctx.now) };
    const prepared = prepareImport(toImportSource(input), deps);
    if (!prepared.ok) {
      const e = prepared.errors[0]!;
      throw new CommandError('validation_error', `${e.path}: ${e.message}`, e.path);
    }
    const result = applyImport(prepared.plan, deps);
    if (result.status === 'failed') {
      const e = result.error;
      throw new CommandError(e.code, `${e.path ? `${e.path}: ` : ''}${e.message}`, e.path || undefined);
    }
    if (result.status === 'already_imported')
      return {
        status: 'already_imported' as const,
        import_id: result.import_id,
        summary: result.notice,
        counts: {},
        created: 0,
      };
    return {
      status: 'applied' as const,
      import_id: result.import_id,
      summary: result.summary,
      counts: result.counts,
      created: result.created.length,
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    apply_import: typeof command;
  }
}
