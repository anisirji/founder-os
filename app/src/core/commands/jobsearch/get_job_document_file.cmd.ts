import { existsSync, readFileSync } from 'node:fs';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobDocuments } from '../../db/tables/jobsearch';
import { absoluteJobPath } from '../../jobsearch/files';

/**
 * The bytes of a job document's PDF (the rendered résumé, or an uploaded PDF/DOCX) for the in-app viewer, which
 * turns them into a blob. Not an AI or MCP tool (agents read paths from get_job_document).
 */
const command = defineCommand({
  name: 'get_job_document_file',
  description: 'Read a job document file (rendered PDF or upload) for display.',
  input: z.object({ id: z.string().min(1), which: z.enum(['rendered', 'original']).default('rendered') }),
  output: z.object({ mime: z.string(), name: z.string(), data: z.instanceof(Uint8Array) }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run(ctx, input) {
    const doc = ctx.getOrThrow(jobDocuments, input.id);
    const rel = input.which === 'rendered' ? doc.renderedPdfPath : doc.filePath;
    if (!rel)
      throw new CommandError(
        'not_found',
        input.which === 'rendered' ? 'This document has no rendered PDF yet' : 'This document has no file',
      );
    const abs = absoluteJobPath(rel);
    if (!existsSync(abs)) throw new CommandError('not_found', 'The file is missing on disk');
    const pdf = input.which === 'rendered' || doc.format === 'pdf';
    return {
      mime: pdf
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      name: doc.fileName ?? `${doc.title} v${doc.version}.pdf`,
      data: new Uint8Array(readFileSync(abs)),
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_job_document_file: typeof command;
  }
}
