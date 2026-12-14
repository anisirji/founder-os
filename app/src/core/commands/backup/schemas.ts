import { z } from 'zod';
import type { BackupInfo } from '../../importexport/backup';

export const backupInfo = z.object({
  id: z.string(),
  kind: z.enum(['daily', 'manual', 'pre-restore']),
  created_at: z.string(),
  db_size: z.number(),
  counts: z.record(z.string(), z.number()),
  attachments: z.object({ count: z.number(), total_bytes: z.number() }),
  dir: z.string(),
});

export const pickInfo = (b: BackupInfo): z.output<typeof backupInfo> => ({
  id: b.id,
  kind: b.kind,
  created_at: b.created_at,
  db_size: b.db_size,
  counts: b.counts,
  attachments: b.attachments,
  dir: b.dir,
});
