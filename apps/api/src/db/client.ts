import type { BatchItem } from 'drizzle-orm/batch';
import { drizzle } from 'drizzle-orm/d1';
import * as schema from './schema';

/**
 * Creates the Drizzle client for a D1 binding. Cheap to call: create one per request
 * from `c.env.DB`; do not cache it across requests.
 *
 * This is the platform-level (control plane) accessor. Tenant data is reached through
 * TenantDb (db/tenant.ts) so every query carries tenant_id.
 */
export function createDb(d1: D1Database) {
  return drizzle(d1, { schema });
}

export type Database = ReturnType<typeof createDb>;

/**
 * Runs statements as one D1 batch (one transaction: all or nothing), for lists built
 * conditionally. Drizzle's `batch()` needs a non-empty tuple type; this checks it at runtime.
 */
export async function runBatch(db: Database, statements: BatchItem<'sqlite'>[]) {
  const [first, ...rest] = statements;
  if (!first) return;
  await db.batch([first, ...rest]);
}
