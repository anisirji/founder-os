import { z } from 'zod';
import type { ImportPreview } from '../../importexport';

export const importIssue = z.object({ path: z.string(), code: z.string(), message: z.string() });

export const previewResult = z.object({
  status: z.enum(['ready', 'already_imported', 'invalid']),
  preview: z.custom<ImportPreview>().nullable(),
  errors: z.array(importIssue),
  warnings: z.array(importIssue),
});
