import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobDocuments } from '../../db/tables/jobsearch';
import { sha256 } from '../../jobsearch/files';
import { documentRow } from './schemas';

/** Records the rendered PDF of a Markdown document (internal; run by render_resume_pdf after writing the file). */
const command = defineCommand({
  name: 'set_job_document_rendered',
  description: 'Record the rendered PDF path of a job document (internal).',
  input: z.object({
    id: z.string().min(1),
    renderedPdfPath: z.string().min(1).max(500),
    markdownHash: z.string().min(1),
  }),
  output: documentRow,
  mutates: true,
  exposeToAi: false,
  run(ctx, input) {
    const doc = ctx.getOrThrow(jobDocuments, input.id);
    if (sha256(doc.markdown ?? '') !== input.markdownHash)
      throw new CommandError('conflict', 'The document changed while rendering; render again');
    if (doc.lockedAt && doc.renderedPdfPath)
      throw new CommandError('conflict', 'This document was submitted; its PDF is kept as sent');
    return ctx.update(jobDocuments, doc.id, {
      renderedPdfPath: input.renderedPdfPath,
      renderedAt: ctx.nowIso,
    });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    set_job_document_rendered: typeof command;
  }
}
