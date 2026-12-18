import { and, eq, type SQL } from 'drizzle-orm';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import type { Database } from './client';

/**
 * Database access for one tenant (decision D-003). Repositories of tenant-owned tables take
 * a TenantDb as their first argument and build every query through it, so the tenant id
 * always comes from the verified request context, never from request input.
 *
 * `scripts/check-tenant-scope.mjs` (CI) checks that repositories follow this rule, and each
 * module's isolation tests check the behaviour.
 */
export class TenantDb {
  constructor(
    readonly db: Database,
    readonly tenantId: string,
  ) {}

  /** `tenant_id = <this tenant>` AND every given condition: the WHERE for tenant-owned rows. */
  scope(tenantColumn: SQLiteColumn, ...conditions: (SQL | undefined)[]): SQL {
    return and(eq(tenantColumn, this.tenantId), ...conditions) as SQL;
  }

  /** An insert row stamped with this tenant's id. Any tenantId in `values` is overwritten. */
  row<T extends { tenantId: string }>(values: Omit<T, 'tenantId'> & { tenantId?: string }): T {
    return { ...values, tenantId: this.tenantId } as T;
  }
}
