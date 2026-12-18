import type { CallbackOrderStatus, DeliveryOutcome, IntegrationEventKind } from '@dinegrid/shared';
import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import {
  branches,
  integrationCallbacks,
  integrationDeliveries,
  integrationEvents,
  integrationItemMappings,
  integrationProviders,
  menuItems,
  menuItemVariants,
  orderItems,
  orders,
  tenantIntegrations,
  users,
} from '../../db/schema';
import type { TenantDb } from '../../db/tenant';
import { newId } from '../../lib/id';

/** Order aggregator connections of one restaurant (D-216). */

export type IntegrationRow = typeof tenantIntegrations.$inferSelect;

function selectIntegrations(tdb: TenantDb) {
  return tdb.db
    .select({ integration: tenantIntegrations, branchName: branches.name })
    .from(tenantIntegrations)
    .innerJoin(
      branches,
      and(
        eq(branches.id, tenantIntegrations.branchId),
        eq(branches.tenantId, tenantIntegrations.tenantId),
      ),
    );
}

export function listIntegrations(tdb: TenantDb) {
  return selectIntegrations(tdb)
    .where(tdb.scope(tenantIntegrations.tenantId))
    .orderBy(branches.name, tenantIntegrations.provider)
    .all();
}

export function findIntegration(tdb: TenantDb, id: string) {
  return selectIntegrations(tdb)
    .where(tdb.scope(tenantIntegrations.tenantId, eq(tenantIntegrations.id, id)))
    .get();
}

export function findByOutlet(tdb: TenantDb, branchId: string, provider: string) {
  return tdb.db
    .select()
    .from(tenantIntegrations)
    .where(
      tdb.scope(
        tenantIntegrations.tenantId,
        eq(tenantIntegrations.branchId, branchId),
        eq(tenantIntegrations.provider, provider as IntegrationRow['provider']),
      ),
    )
    .get();
}

export function insertIntegration(tdb: TenantDb, row: Omit<IntegrationRow, 'tenantId'>) {
  return tdb.db.insert(tenantIntegrations).values(tdb.row<IntegrationRow>(row));
}

/** Changes a connection only while it is in one of `from` (a race leaves it unchanged). */
export function updateIntegration(
  tdb: TenantDb,
  id: string,
  set: Partial<Omit<IntegrationRow, 'id' | 'tenantId'>>,
  from?: readonly IntegrationRow['status'][],
) {
  return tdb.db
    .update(tenantIntegrations)
    .set({ ...set, version: sql`${tenantIntegrations.version} + 1` })
    .where(
      tdb.scope(
        tenantIntegrations.tenantId,
        eq(tenantIntegrations.id, id),
        from ? inArray(tenantIntegrations.status, [...from]) : undefined,
      ),
    );
}

/** The connection is in `statuses` (for batch assertions). */
export function isInStatusSql(
  tdb: TenantDb,
  id: string,
  statuses: readonly IntegrationRow['status'][],
  connected: boolean | null = null,
) {
  return sql`EXISTS (SELECT 1 FROM ${tenantIntegrations} WHERE ${tdb.scope(
    tenantIntegrations.tenantId,
    eq(tenantIntegrations.id, id),
    inArray(tenantIntegrations.status, [...statuses]),
    connected === null
      ? undefined
      : connected
        ? isNotNull(tenantIntegrations.secretEnc)
        : isNull(tenantIntegrations.secretEnc),
  )})`;
}

/** Approved, connected and its provider on (for the batch that writes an incoming order). */
export function isActiveSql(tdb: TenantDb, id: string) {
  return sql`EXISTS (SELECT 1 FROM ${tenantIntegrations}
    JOIN ${integrationProviders} ON ${integrationProviders.code} = ${tenantIntegrations.provider}
    WHERE ${tenantIntegrations.tenantId} = ${tdb.tenantId} AND ${tenantIntegrations.id} = ${id}
      AND ${tenantIntegrations.status} = 'approved' AND ${tenantIntegrations.secretEnc} IS NOT NULL
      AND ${integrationProviders.enabled} = 1)`;
}

export function insertEvent(
  tdb: TenantDb,
  integrationId: string,
  kind: IntegrationEventKind,
  note: string | null,
  actorUserId: string | null,
  now: number,
) {
  return tdb.db.insert(integrationEvents).values({
    id: newId(),
    tenantId: tdb.tenantId,
    integrationId,
    kind,
    note,
    actorUserId,
    createdAt: now,
  });
}

export function history(tdb: TenantDb, integrationId: string, limit = 30) {
  return tdb.db
    .select({ event: integrationEvents, by: users.displayName })
    .from(integrationEvents)
    .leftJoin(users, eq(users.id, integrationEvents.actorUserId))
    .where(
      tdb.scope(integrationEvents.tenantId, eq(integrationEvents.integrationId, integrationId)),
    )
    .orderBy(desc(integrationEvents.createdAt), desc(integrationEvents.id))
    .limit(limit)
    .all();
}

export function deliveries(tdb: TenantDb, integrationId: string, limit = 20) {
  return tdb.db
    .select({ delivery: integrationDeliveries, number: orders.number })
    .from(integrationDeliveries)
    .leftJoin(
      orders,
      and(
        eq(orders.id, integrationDeliveries.orderId),
        eq(orders.tenantId, integrationDeliveries.tenantId),
      ),
    )
    .where(
      tdb.scope(
        integrationDeliveries.tenantId,
        eq(integrationDeliveries.integrationId, integrationId),
      ),
    )
    .orderBy(desc(integrationDeliveries.receivedAt), desc(integrationDeliveries.id))
    .limit(limit)
    .all();
}

export function findDelivery(tdb: TenantDb, integrationId: string, deliveryId: string) {
  return tdb.db
    .select({ delivery: integrationDeliveries, number: orders.number })
    .from(integrationDeliveries)
    .leftJoin(
      orders,
      and(
        eq(orders.id, integrationDeliveries.orderId),
        eq(orders.tenantId, integrationDeliveries.tenantId),
      ),
    )
    .where(
      tdb.scope(
        integrationDeliveries.tenantId,
        eq(integrationDeliveries.integrationId, integrationId),
        eq(integrationDeliveries.deliveryId, deliveryId),
      ),
    )
    .get();
}

export type DeliveryRecord = {
  integrationId: string;
  deliveryId: string;
  event: string | null;
  externalOrderId: string | null;
  outcome: DeliveryOutcome;
  error: string | null;
  orderId: string | null;
  payload: string;
};

/** Records a delivery; a delivery id sent again (after a rejection) updates its row. */
export function recordDelivery(tdb: TenantDb, record: DeliveryRecord, now: number) {
  return tdb.db
    .insert(integrationDeliveries)
    .values({
      id: newId(),
      tenantId: tdb.tenantId,
      ...record,
      attempts: 1,
      receivedAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [integrationDeliveries.integrationId, integrationDeliveries.deliveryId],
      set: {
        event: record.event,
        externalOrderId: record.externalOrderId,
        outcome: record.outcome,
        error: record.error,
        orderId: record.orderId,
        payload: record.payload,
        attempts: sql`${integrationDeliveries.attempts} + 1`,
        updatedAt: now,
      },
      setWhere: eq(integrationDeliveries.tenantId, tdb.tenantId),
    });
}

/** Last event, order and error times on the connection (no version change: not a setting). */
export function touch(
  tdb: TenantDb,
  id: string,
  now: number,
  what: { order?: boolean; error?: string | null },
) {
  return tdb.db
    .update(tenantIntegrations)
    .set({
      lastEventAt: now,
      ...(what.order ? { lastOrderAt: now } : {}),
      ...(what.error ? { lastError: what.error.slice(0, 300), lastErrorAt: now } : {}),
    })
    .where(tdb.scope(tenantIntegrations.tenantId, eq(tenantIntegrations.id, id)));
}

export async function usage(tdb: TenantDb, ids: string[]) {
  if (ids.length === 0) return { orders: [], deliveries: [], callbacks: [] };
  const [orderCounts, deliveryCounts, callbackCounts] = await Promise.all([
    tdb.db
      .select({ id: orders.integrationId, n: sql<number>`count(*)` })
      .from(orders)
      .where(tdb.scope(orders.tenantId, inArray(orders.integrationId, ids)))
      .groupBy(orders.integrationId)
      .all(),
    tdb.db
      .select({
        id: integrationDeliveries.integrationId,
        outcome: integrationDeliveries.outcome,
        n: sql<number>`count(*)`,
      })
      .from(integrationDeliveries)
      .where(
        tdb.scope(
          integrationDeliveries.tenantId,
          inArray(integrationDeliveries.integrationId, ids),
        ),
      )
      .groupBy(integrationDeliveries.integrationId, integrationDeliveries.outcome)
      .all(),
    tdb.db
      .select({
        id: integrationCallbacks.integrationId,
        state: integrationCallbacks.state,
        n: sql<number>`count(*)`,
      })
      .from(integrationCallbacks)
      .where(
        tdb.scope(
          integrationCallbacks.tenantId,
          inArray(integrationCallbacks.integrationId, ids),
          inArray(integrationCallbacks.state, ['pending', 'failed']),
        ),
      )
      .groupBy(integrationCallbacks.integrationId, integrationCallbacks.state)
      .all(),
  ]);
  return { orders: orderCounts, deliveries: deliveryCounts, callbacks: callbackCounts };
}

export function mappings(tdb: TenantDb, integrationId: string) {
  return tdb.db
    .select({
      mapping: integrationItemMappings,
      itemName: menuItems.name,
      variantName: menuItemVariants.name,
    })
    .from(integrationItemMappings)
    .innerJoin(
      menuItems,
      and(
        eq(menuItems.id, integrationItemMappings.menuItemId),
        eq(menuItems.tenantId, integrationItemMappings.tenantId),
      ),
    )
    .innerJoin(
      menuItemVariants,
      and(
        eq(menuItemVariants.id, integrationItemMappings.variantId),
        eq(menuItemVariants.tenantId, integrationItemMappings.tenantId),
      ),
    )
    .where(
      tdb.scope(
        integrationItemMappings.tenantId,
        eq(integrationItemMappings.integrationId, integrationId),
      ),
    )
    .orderBy(integrationItemMappings.platformItemRef)
    .all();
}

export function mappingsFor(tdb: TenantDb, integrationId: string, refs: string[]) {
  if (refs.length === 0) return Promise.resolve([]);
  return tdb.db
    .select()
    .from(integrationItemMappings)
    .where(
      tdb.scope(
        integrationItemMappings.tenantId,
        eq(integrationItemMappings.integrationId, integrationId),
        inArray(integrationItemMappings.platformItemRef, refs),
      ),
    )
    .all();
}

/** Platform items that arrived without a dish and have no mapping yet. */
export function unmatched(tdb: TenantDb, integrationId: string) {
  return tdb.db
    .select({
      platformItemRef: sql<string>`${orderItems.platformItemRef}`,
      name: sql<string>`max(${orderItems.itemName})`,
      times: sql<number>`count(*)`,
    })
    .from(orderItems)
    .innerJoin(
      orders,
      and(eq(orders.id, orderItems.orderId), eq(orders.tenantId, orderItems.tenantId)),
    )
    .where(
      tdb.scope(
        orderItems.tenantId,
        eq(orders.integrationId, integrationId),
        isNull(orderItems.menuItemId),
        isNotNull(orderItems.platformItemRef),
        sql`NOT EXISTS (SELECT 1 FROM ${integrationItemMappings} m
          WHERE m.tenant_id = ${orderItems.tenantId} AND m.integration_id = ${integrationId}
            AND m.platform_item_ref = ${orderItems.platformItemRef})`,
      ),
    )
    .groupBy(orderItems.platformItemRef)
    .orderBy(desc(sql`count(*)`))
    .limit(50)
    .all();
}

export function upsertMapping(
  tdb: TenantDb,
  row: { integrationId: string; platformItemRef: string; menuItemId: string; variantId: string },
  userId: string,
  now: number,
) {
  return tdb.db
    .insert(integrationItemMappings)
    .values({ ...row, tenantId: tdb.tenantId, createdByUserId: userId, createdAt: now })
    .onConflictDoUpdate({
      target: [integrationItemMappings.integrationId, integrationItemMappings.platformItemRef],
      set: {
        menuItemId: row.menuItemId,
        variantId: row.variantId,
        createdByUserId: userId,
        createdAt: now,
      },
      setWhere: eq(integrationItemMappings.tenantId, tdb.tenantId),
    });
}

export function deleteMapping(tdb: TenantDb, integrationId: string, ref: string) {
  return tdb.db
    .delete(integrationItemMappings)
    .where(
      tdb.scope(
        integrationItemMappings.tenantId,
        eq(integrationItemMappings.integrationId, integrationId),
        eq(integrationItemMappings.platformItemRef, ref),
      ),
    );
}

/**
 * Queues a status report for an order that came from an integration, only when its
 * connection has a callback address (one INSERT … SELECT, for the decision's batch).
 */
export function queueCallback(
  tdb: TenantDb,
  integrationId: string,
  orderId: string,
  status: CallbackOrderStatus,
  reason: string | null,
  now: number,
) {
  return tdb.db.insert(integrationCallbacks).select(
    sql`SELECT ${newId()}, ${tdb.tenantId}, ${integrationId}, ${orderId}, ${status}, ${reason},
        'pending', 0, ${now}, NULL, NULL, ${now}
      FROM ${tenantIntegrations}
      WHERE ${tenantIntegrations.tenantId} = ${tdb.tenantId} AND ${tenantIntegrations.id} = ${integrationId}
        AND ${tenantIntegrations.callbackUrl} IS NOT NULL`,
  );
}
