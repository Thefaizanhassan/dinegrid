import { drizzle } from 'drizzle-orm/d1';
import * as schema from './schema';

/**
 * Creates the Drizzle client for a D1 binding. Cheap to call: create one per request
 * from `c.env.DB`; do not cache it across requests.
 *
 * This is the platform-level (control plane) accessor. Tenant data will be reached
 * through a tenant-scoped accessor (TenantDb, Task 1.6) so every query carries tenant_id.
 */
export function createDb(d1: D1Database) {
  return drizzle(d1, { schema });
}

export type Database = ReturnType<typeof createDb>;
