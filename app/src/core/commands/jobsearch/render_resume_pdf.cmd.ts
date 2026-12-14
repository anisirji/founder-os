import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobDocuments } from '../../db/tables/jobsearch';
import { getConnectRuntime } from '../../importexport/runtimePort';
import { absoluteJobPath, JOB_FILES_DIR, jobFileExists, sha256, writeJobFile } from '../../jobsearch/files';
import { renderResumeHtml } from '../../jobsearch/markdown';
import { getResumePdfRenderer } from '../../jobsearch/pdfPort';
import { JOBS_MCP_GROUP } from './schemas';

const command = defineCommand({
  name: 'render_resume_pdf',
  description:
    'Render a Markdown résumé / cover letter to PDF with the app’s clean print template (hidden window, printToPDF). Returns the PDF path. A submitted document keeps its first rendered PDF.',
  input: z.object({ documentId: z.string().min(1), force: z.boolean().default(false) }),
  output: z.object({
    documentId: z.string(),
    pdfPath: z.string(),
    absolutePath: z.string(),
    bytes: z.number().int(),
    renderedAt: z.string(),
    reused: z.boolean(),
  }),
  mutates: false,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  async run(ctx, input) {
    const doc = ctx.getOrThrow(jobDocuments, input.documentId);
    if (doc.format !== 'markdown' || !doc.markdown)
      throw new CommandError('validation_error', 'Only Markdown documents can be rendered', 'documentId');
    if (doc.renderedPdfPath && jobFileExists(doc.renderedPdfPath) && (!input.force || doc.lockedAt))
      return {
        documentId: doc.id,
        pdfPath: doc.renderedPdfPath,
        absolutePath: absoluteJobPath(doc.renderedPdfPath),
        bytes: 0,
        renderedAt: doc.renderedAt ?? ctx.nowIso,
        reused: true,
      };
    const pdf = await getResumePdfRenderer()(renderResumeHtml(doc.markdown, doc.title));
    if (!pdf.length) throw new CommandError('internal', 'The PDF renderer returned nothing');
    const rel = `${JOB_FILES_DIR}/${doc.id}-v${doc.version}${input.force ? `-${ctx.now.getTime()}` : ''}.pdf`;
    const abs = writeJobFile(rel, pdf);
    const res = await getConnectRuntime().bus.run(
      'set_job_document_rendered',
      { id: doc.id, renderedPdfPath: rel, markdownHash: sha256(doc.markdown) },
      { actor: ctx.actor, batchId: ctx.batchId },
    );
    if (!res.ok) throw new CommandError(res.error.code, res.error.message);
    return {
      documentId: doc.id,
      pdfPath: rel,
      absolutePath: abs,
      bytes: pdf.length,
      renderedAt: res.data.renderedAt!,
      reused: false,
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    render_resume_pdf: typeof command;
  }
}
