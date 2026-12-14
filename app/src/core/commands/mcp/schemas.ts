import { z } from 'zod';
import { MCP_APPROVAL_STATUSES } from '../../db/tables/mcp';
import { MCP_GROUPS } from '../../mcp/groups';

export const approvalSchema = z.object({
  id: z.string(),
  command: z.string(),
  input: z.unknown(),
  summary: z.string(),
  entityCount: z.number(),
  status: z.enum(MCP_APPROVAL_STATUSES),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
  result: z.unknown().nullable(),
  error: z.string().nullable(),
  batchId: z.string().nullable(),
});

/** A remote MCP sign-in waiting for the owner (OAuth consent). */
export const consentRequestSchema = z.object({
  id: z.string(),
  clientId: z.string(),
  clientName: z.string(),
  clientKind: z.enum(['dcr', 'cimd']),
  redirectHost: z.string(),
  scopes: z.array(z.string()),
  displayCode: z.string(),
  createdAt: z.string(),
  expiresAt: z.string(),
});

/** A per-device MCP access token as listed in Settings (never the token itself). */
export const accessTokenSchema = z.object({
  id: z.string(),
  name: z.string(),
  displayPrefix: z.string(),
  groups: z.array(z.enum(MCP_GROUPS)),
  expiresAt: z.string().nullable(),
  clientNote: z.string().nullable(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
  lastUsedIp: z.string().nullable(),
  revokedAt: z.string().nullable(),
  status: z.enum(['active', 'expired', 'revoked']),
});
