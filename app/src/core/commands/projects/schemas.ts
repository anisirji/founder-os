import { z } from 'zod';
import { PROJECT_AREAS, PROJECT_STATUSES } from '../../db/schema';

export const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a #RRGGBB colour');

/** Output shape of a project row (shared by project commands). */
export const projectSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string(),
  area: z.enum(PROJECT_AREAS),
  archived: z.boolean(),
  status: z.enum(PROJECT_STATUSES),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});
