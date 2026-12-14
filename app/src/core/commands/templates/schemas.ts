import { z } from 'zod';
import { BLOCK_KINDS } from '../../db/schema';

export const templateBlockSchema = z.object({
  start: z.string(),
  end: z.string(),
  title: z.string(),
  projectId: z.string().nullable().optional(),
  kind: z.enum(BLOCK_KINDS),
  focusProjectSlot: z.boolean().optional(),
});

export const dayTemplateSchema = z.object({
  id: z.string(),
  weekday: z.number().int(),
  name: z.string(),
  blocks: z.array(templateBlockSchema),
  active: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});

export const projectMapSchema = z.object({
  id: z.string(),
  weekday: z.number().int(),
  projectId: z.string().nullable(),
  label: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});
