import { eq, sql, type SQL } from 'drizzle-orm';
import { runningCosts } from '../../../db/schema';
import type { TenantDb } from '../../../db/tenant';

/** Rent, salaries and other monthly costs the restaurant entered (D-241). */

export type RunningCost = typeof runningCosts.$inferSelect;
type NewCost = typeof runningCosts.$inferInsert;

export function listCosts(tdb: TenantDb, branchIds: readonly string[]) {
  return tdb.db
    .select()
    .from(runningCosts)
    .where(
      tdb.scope(
        runningCosts.tenantId,
        sql`${runningCosts.branchId} IN (SELECT value FROM json_each(${JSON.stringify(branchIds)}))`,
      ),
    )
    .orderBy(runningCosts.category, runningCosts.name, runningCosts.fromMonth)
    .all();
}

export function findCost(tdb: TenantDb, id: string) {
  return tdb.db
    .select()
    .from(runningCosts)
    .where(tdb.scope(runningCosts.tenantId, eq(runningCosts.id, id)))
    .get();
}

export function costUnchanged(tdb: TenantDb, id: string, version: number): SQL {
  return sql`EXISTS (SELECT 1 FROM ${runningCosts} c
    WHERE c.tenant_id = ${tdb.tenantId} AND c.id = ${id} AND c.version = ${version})`;
}

export function insertCost(tdb: TenantDb, row: Omit<NewCost, 'tenantId'>) {
  return tdb.db.insert(runningCosts).values(tdb.row<NewCost>(row));
}

export function updateCost(tdb: TenantDb, id: string, values: Partial<NewCost>) {
  return tdb.db
    .update(runningCosts)
    .set(values)
    .where(tdb.scope(runningCosts.tenantId, eq(runningCosts.id, id)));
}

export function deleteCost(tdb: TenantDb, id: string) {
  return tdb.db
    .delete(runningCosts)
    .where(tdb.scope(runningCosts.tenantId, eq(runningCosts.id, id)));
}
