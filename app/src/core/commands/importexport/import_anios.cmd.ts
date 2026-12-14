import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { getConnectRuntime } from '../../importexport/runtimePort';
import { importSourceInput } from '../../importexport/source';
import previewImport from './preview_import.cmd';
import { previewResult } from './schemas';

/**
 * Import an .anios.json (SPEC §8). `confirm: false` (default) only previews. `confirm: true` applies the file as
 * actor `import` in one undo batch; an import_id seen before is a no-op with an "already imported" notice.
 */
const command = defineCommand({
  name: 'import_anios',
  description: 'Import an .anios.json file: preview first, then apply with confirm: true.',
  input: importSourceInput.extend({ confirm: z.boolean().default(false) }),
  output: z.object({
    applied: z.boolean(),
    status: z.enum(['ready', 'already_imported', 'invalid', 'applied']),
    preview: previewResult.shape.preview,
    errors: previewResult.shape.errors,
    import_id: z.string().nullable(),
    summary: z.string().nullable(),
    batch_id: z.string().nullable(),
  }),
  mutates: false,
  exposeToAi: false,
  async run(ctx, input) {
    const { confirm, ...source } = input;
    const preview = await previewImport.run(ctx, source);
    const base = {
      preview: preview.preview,
      errors: preview.errors,
      import_id: preview.preview?.import_id ?? null,
      summary: preview.preview?.summary ?? null,
      batch_id: null,
    };
    if (preview.status === 'invalid') {
      const e = preview.errors[0];
      throw new CommandError('validation_error', e ? `${e.path}: ${e.message}` : 'Invalid file', e?.path);
    }
    if (!confirm || preview.status === 'already_imported')
      return { ...base, applied: false, status: preview.status };
    const res = await getConnectRuntime().bus.runRaw('apply_import', source, { actor: 'import' });
    if (!res.ok) throw new CommandError(res.error.code, res.error.message, res.error.field);
    const data = res.data as { status: 'applied' | 'already_imported'; summary: string; import_id: string };
    return {
      ...base,
      applied: data.status === 'applied',
      status: data.status,
      import_id: data.import_id,
      summary: data.summary,
      batch_id: res.undoToken ?? null,
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    import_anios: typeof command;
  }
}
