import { defineCommand } from '../../bus/types';
import { prepareImport } from '../../importexport';
import { importerDepsFromCtx } from '../../importexport/appAdapter';
import { attachmentStore } from '../../importexport/attachments';
import { importSourceInput, toImportSource } from '../../importexport/source';
import { previewResult } from './schemas';

/** Validate an .anios.json / ZIP bundle and describe what it would do ("Will create 6 tasks…"). Writes nothing. */
const command = defineCommand({
  name: 'preview_import',
  description: 'Preview an .anios.json import without changing anything.',
  input: importSourceInput,
  output: previewResult,
  mutates: false,
  exposeToAi: false,
  run(ctx, input) {
    const deps = { ...importerDepsFromCtx(ctx), ...attachmentStore(ctx.now) };
    const prepared = prepareImport(toImportSource(input), deps);
    if (!prepared.ok)
      return {
        status: 'invalid' as const,
        preview: null,
        errors: prepared.errors,
        warnings: prepared.warnings,
      };
    return {
      status: prepared.status,
      preview: prepared.preview,
      errors: [],
      warnings: prepared.preview.warnings,
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    preview_import: typeof command;
  }
}
