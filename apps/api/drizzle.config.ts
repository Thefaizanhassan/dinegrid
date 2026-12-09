import { defineConfig } from 'drizzle-kit';

// drizzle-kit only *generates* SQL migrations here. They are reviewed by hand, committed,
// and applied by Wrangler (`wrangler d1 migrations apply`), which tracks them in D1.
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema/index.ts',
  out: './migrations',
});
