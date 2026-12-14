import { sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * Scheduler bookkeeping (key → value), written directly by the scheduler like `jobs` (infrastructure,
 * not change-logged, never undone):
 * - `heartbeat`: last moment the app was known alive (every tick, ≤ 60 s) — crash / app-closed recovery
 * - `suspend`: powerMonitor 'suspend' time, cleared after the resume reconcile
 * - `reminder:<key>`: block reminders already shown (dedupe across relaunches)
 */
export const trackingState = sqliteTable('tracking_state', {
  /** the key */
  id: text('id').primaryKey(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
  value: text('value'),
});
