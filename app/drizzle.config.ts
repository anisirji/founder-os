import { defineConfig } from 'drizzle-kit';

// Used only to *draft* SQL for new migrations into .tmp/drizzle (see docs/CONVENTIONS.md).
// The app does not use drizzle-kit's journal; it applies src/core/db/migrations/*.sql in name order.
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/core/db/schema.ts',
  out: './.tmp/drizzle',
});
