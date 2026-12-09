import { sql } from 'drizzle-orm';
import { check, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * Always empty. Inserting into it always fails its CHECK, which aborts the whole D1
 * batch. `batchAssertion()` (db/assert.ts) inserts a row only when a condition is false,
 * turning "this must still hold when the batch runs" into an atomic guard, e.g. a plan
 * limit that two concurrent requests could otherwise both pass.
 */
export const batchAssertions = sqliteTable(
  'batch_assertions',
  { name: text('name').notNull() },
  () => [check('batch_assertions_never', sql`0`)],
);
