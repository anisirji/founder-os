import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { bytes } from '../../bus/zod';
import { newId } from '../../db/ids';
import { jobApplications } from '../../db/schema';
import { JOB_DOCUMENT_KINDS, jobDocuments } from '../../db/tables/jobsearch';
import { JOB_FILES_DIR, writeJobFile } from '../../jobsearch/files';
import { getOpportunity } from '../../jobsearch/records';
import { documentRow, JOBS_MCP_GROUP, text } from './schemas';

const MAX = 15 * 1024 * 1024;

const command = defineCommand({
  name: 'upload_job_document',
  description:
    'Add a résumé / cover letter the owner made as a PDF or DOCX file (bytes, or base64 for MCP clients). It is versioned and frozen like Markdown documents once submitted.',
  input: z.object({
    kind: z.enum(JOB_DOCUMENT_KINDS),
    title: text(200).min(1, 'Title is required'),
    fileName: text(200).regex(/\.(pdf|docx)$/i, 'Use a .pdf or .docx file'),
    bytes: bytes().optional(),
    contentBase64: z
      .string()
      .max(Math.ceil((MAX * 4) / 3) + 4)
      .optional(),
    applicationId: z.string().nullish(),
    opportunityId: z.string().nullish(),
    /** upload a new version of this document lineage */
    previousId: z.string().nullish(),
  }),
  output: documentRow,
  mutates: true,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const data =
      input.bytes ??
      (input.contentBase64 ? new Uint8Array(Buffer.from(input.contentBase64, 'base64')) : null);
    if (!data?.length)
      throw new CommandError('validation_error', 'bytes: Pass the file bytes or contentBase64', 'bytes');
    if (data.length > MAX)
      throw new CommandError('validation_error', 'bytes: File is larger than 15 MB', 'bytes');
    const format = /\.pdf$/i.test(input.fileName) ? 'pdf' : 'docx';
    if (format === 'pdf' && Buffer.from(data.subarray(0, 5)).toString('latin1') !== '%PDF-')
      throw new CommandError('validation_error', 'bytes: Not a PDF file', 'bytes');
    if (format === 'docx' && !(data[0] === 0x50 && data[1] === 0x4b))
      throw new CommandError('validation_error', 'bytes: Not a DOCX file', 'bytes');
    const app = input.applicationId ? ctx.getOrThrow(jobApplications, input.applicationId) : null;
    const prev = input.previousId ? ctx.getOrThrow(jobDocuments, input.previousId) : null;
    const opp = getOpportunity(ctx.db, input.opportunityId ?? app?.opportunityId ?? prev?.opportunityId);
    const id = newId(ctx.now.getTime());
    const rel = `${JOB_FILES_DIR}/${id}.${format}`;
    writeJobFile(rel, data);
    let version = 1;
    if (prev) {
      const versions = ctx.db
        .select({ v: jobDocuments.version, l: jobDocuments.lineageId })
        .from(jobDocuments)
        .all();
      version = Math.max(...versions.filter((x) => x.l === prev.lineageId).map((x) => x.v)) + 1;
    }
    return ctx.insert(jobDocuments, {
      id,
      kind: input.kind,
      title: input.title,
      lineageId: prev?.lineageId ?? id,
      version,
      previousId: prev?.id ?? null,
      format,
      filePath: rel,
      fileName: input.fileName,
      applicationId: app?.id ?? prev?.applicationId ?? null,
      opportunityId: opp?.id ?? null,
    });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    upload_job_document: typeof command;
  }
}
