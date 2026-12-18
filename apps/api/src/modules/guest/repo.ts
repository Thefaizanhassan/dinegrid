// tenant-scope: platform — a guest's cookie secret is the only input; its row names the tenant.
import { and, eq } from 'drizzle-orm';
import type { Database } from '../../db/client';
import {
  branches,
  customers,
  diningSessions,
  diningTables,
  floors,
  guestSessions,
  tenants,
} from '../../db/schema';

/**
 * The guest session behind a cookie, with its sitting, table and outlet, whatever their
 * state: the caller decides whether it still counts (ended, expired, closed, idle,
 * archived) and says why when it does not.
 */
export function findGuestByTokenHash(db: Database, tokenHash: string) {
  return db
    .select({
      guest: guestSessions,
      dining: diningSessions,
      tableCode: diningTables.code,
      tableStatus: diningTables.status,
      floorName: floors.name,
      branchName: branches.name,
      branchStatus: branches.status,
      tenantStatus: tenants.status,
      tenantName: tenants.name,
      customerPhone: customers.phone,
      customerName: customers.name,
      customerSince: customers.createdAt,
      customerPrefersVeg: customers.prefersVeg,
    })
    .from(guestSessions)
    .innerJoin(
      diningSessions,
      and(
        eq(diningSessions.id, guestSessions.diningSessionId),
        eq(diningSessions.tenantId, guestSessions.tenantId),
      ),
    )
    .innerJoin(
      diningTables,
      and(
        eq(diningTables.id, diningSessions.tableId),
        eq(diningTables.tenantId, diningSessions.tenantId),
      ),
    )
    .innerJoin(
      floors,
      and(eq(floors.id, diningTables.floorId), eq(floors.tenantId, diningTables.tenantId)),
    )
    .innerJoin(
      branches,
      and(eq(branches.id, diningSessions.branchId), eq(branches.tenantId, diningSessions.tenantId)),
    )
    .innerJoin(tenants, eq(tenants.id, guestSessions.tenantId))
    .leftJoin(
      customers,
      and(
        eq(customers.id, guestSessions.customerId),
        eq(customers.tenantId, guestSessions.tenantId),
      ),
    )
    .where(eq(guestSessions.tokenHash, tokenHash))
    .get();
}
