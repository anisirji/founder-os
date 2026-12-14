import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * DECISIONS §23: MCP changes touching > 3 entities (or apply_schedule) wait here for the owner. Nothing applies
 * until approved in Founder OS; approve/reject are commands, so both are logged and undoable.
 */
export const MCP_APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'failed'] as const;
export const mcpApprovals = sqliteTable(
  'mcp_approvals',
  {
    id: text('id').primaryKey(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    deletedAt: text('deleted_at'),
    /** command the MCP client asked for */
    command: text('command').notNull(),
    /** validated command input (as sent by the client) */
    input: text('input', { mode: 'json' }).$type<unknown>().notNull(),
    /** one-line preview, e.g. "apply_schedule: 5 changes" */
    summary: text('summary').notNull(),
    entityCount: integer('entity_count').notNull().default(0),
    status: text('status', { enum: MCP_APPROVAL_STATUSES }).notNull().default('pending'),
    decidedAt: text('decided_at'),
    /** command output after approval */
    result: text('result', { mode: 'json' }).$type<unknown>(),
    error: text('error'),
    /** undo batch of the applied change */
    batchId: text('batch_id'),
  },
  (t) => [index('mcp_approvals_status_idx').on(t.status, t.createdAt)],
);

export type McpApproval = typeof mcpApprovals.$inferSelect;
