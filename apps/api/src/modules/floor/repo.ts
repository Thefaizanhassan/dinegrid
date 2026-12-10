import { and, eq, gte, inArray, max, ne } from 'drizzle-orm';
import { assistanceRequests, diningSessions, kitchenItems, orders } from '../../db/schema';
import type { TenantDb } from '../../db/tenant';

/**
 * Reads for the floor view (Task 3.5): one query per kind of fact for the whole outlet,
 * however many tables it has. The status itself is worked out in the service.
 */

/** Open sittings of the outlet (guests are counted from `activeGuestsInBranch`). */
export function openSittings(tdb: TenantDb, branchId: string) {
  return tdb.db
    .select({
      id: diningSessions.id,
      tableId: diningSessions.tableId,
      openedAt: diningSessions.openedAt,
    })
    .from(diningSessions)
    .where(
      tdb.scope(
        diningSessions.tenantId,
        eq(diningSessions.branchId, branchId),
        eq(diningSessions.status, 'open'),
      ),
    )
    .all();
}

/** When each table's latest sitting closed, for sittings closed since `since`. */
export function recentlyClosed(tdb: TenantDb, branchId: string, since: number) {
  return tdb.db
    .select({ tableId: diningSessions.tableId, closedAt: max(diningSessions.closedAt) })
    .from(diningSessions)
    .where(
      tdb.scope(
        diningSessions.tenantId,
        eq(diningSessions.branchId, branchId),
        eq(diningSessions.status, 'closed'),
        gte(diningSessions.closedAt, since),
      ),
    )
    .groupBy(diningSessions.tableId)
    .all();
}

const openSitting = and(
  eq(diningSessions.id, orders.diningSessionId),
  eq(diningSessions.tenantId, orders.tenantId),
  eq(diningSessions.status, 'open'),
);

/** Orders of the outlet's open sittings that count (turned-down ones left out). */
export function openOrders(tdb: TenantDb, branchId: string) {
  return tdb.db
    .select({ id: orders.id, diningSessionId: orders.diningSessionId, status: orders.status })
    .from(orders)
    .innerJoin(diningSessions, openSitting)
    .where(tdb.scope(orders.tenantId, eq(orders.branchId, branchId), ne(orders.status, 'rejected')))
    .all();
}

/** Kitchen states of the lines of those orders. */
export function openOrderItems(tdb: TenantDb, branchId: string) {
  return tdb.db
    .select({ orderId: kitchenItems.orderId, status: kitchenItems.status })
    .from(kitchenItems)
    .innerJoin(
      orders,
      and(eq(orders.id, kitchenItems.orderId), eq(orders.tenantId, kitchenItems.tenantId)),
    )
    .innerJoin(diningSessions, openSitting)
    .where(tdb.scope(kitchenItems.tenantId, eq(kitchenItems.branchId, branchId)))
    .all();
}

/** Kinds of the open requests at the outlet's open sittings. */
export function openRequests(tdb: TenantDb, branchId: string) {
  return tdb.db
    .selectDistinct({
      diningSessionId: assistanceRequests.diningSessionId,
      kind: assistanceRequests.kind,
    })
    .from(assistanceRequests)
    .innerJoin(
      diningSessions,
      and(
        eq(diningSessions.id, assistanceRequests.diningSessionId),
        eq(diningSessions.tenantId, assistanceRequests.tenantId),
        eq(diningSessions.status, 'open'),
      ),
    )
    .where(
      tdb.scope(
        assistanceRequests.tenantId,
        eq(assistanceRequests.branchId, branchId),
        inArray(assistanceRequests.status, ['open', 'acknowledged']),
      ),
    )
    .all();
}
