import type { OrderConfirmationMode, StaffAlertMode } from '@dinegrid/shared';
import { asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { branches, branchSettings, users, type Branch, type NewBranch } from '../../db/schema';
import type { TenantDb } from '../../db/tenant';

export type BranchFilter = 'active' | 'archived' | 'all';

/** `onlyIds`: restrict to these branches (a branch-limited member's scope). */
export function listBranches(tdb: TenantDb, filter: BranchFilter, onlyIds?: readonly string[]) {
  return tdb.db
    .select()
    .from(branches)
    .where(
      tdb.scope(
        branches.tenantId,
        filter === 'all' ? undefined : eq(branches.status, filter),
        onlyIds ? inArray(branches.id, [...onlyIds]) : undefined,
      ),
    )
    .orderBy(asc(branches.name), asc(branches.id))
    .all();
}

export function findBranch(tdb: TenantDb, id: string) {
  return tdb.db
    .select()
    .from(branches)
    .where(tdb.scope(branches.tenantId, eq(branches.id, id)))
    .get();
}

export function insertBranch(tdb: TenantDb, row: Omit<NewBranch, 'tenantId'>) {
  return tdb.db.insert(branches).values(tdb.row<NewBranch>(row));
}

export function updateBranch(
  tdb: TenantDb,
  id: string,
  patch: Partial<Omit<Branch, 'id' | 'tenantId' | 'createdAt'>>,
) {
  return tdb.db
    .update(branches)
    .set(patch)
    .where(tdb.scope(branches.tenantId, eq(branches.id, id)));
}

// ---------------------------------------------------------------- settings (Task 3.2)

export function findSettings(tdb: TenantDb, branchId: string) {
  return tdb.db
    .select({ settings: branchSettings, updatedByName: users.displayName })
    .from(branchSettings)
    .innerJoin(users, eq(users.id, branchSettings.updatedByUserId))
    .where(tdb.scope(branchSettings.tenantId, eq(branchSettings.branchId, branchId)))
    .get();
}

/** Creates the outlet's settings row or changes it. */
export function saveSettings(
  tdb: TenantDb,
  branchId: string,
  values: {
    orderConfirmation: OrderConfirmationMode;
    autoAssignWaiters: boolean;
    staffAlerts: StaffAlertMode;
    upiQrOnBills: boolean;
    locationOrdering: boolean;
    latitudeE6: number | null;
    longitudeE6: number | null;
    orderRadiusM: number;
    updatedAt: number;
    updatedByUserId: string;
  },
) {
  return tdb.db
    .insert(branchSettings)
    .values(tdb.row<typeof branchSettings.$inferInsert>({ branchId, ...values }))
    .onConflictDoUpdate({ target: branchSettings.branchId, set: values });
}

/**
 * True when the outlet confirms phone orders automatically (1/0), for use inside the
 * order's batch so the setting in force when the order is stored decides.
 */
export function autoConfirmSql(tdb: TenantDb, branchId: string): SQL {
  return sql`coalesce((SELECT ${branchSettings.orderConfirmation} = 'auto' FROM ${branchSettings}
    WHERE ${branchSettings.tenantId} = ${tdb.tenantId} AND ${branchSettings.branchId} = ${branchId}), 0)`;
}
