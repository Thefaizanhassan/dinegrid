import type { KitchenItemStatus } from '@dinegrid/shared';
import { and, asc, eq, inArray, ne, sql, type SQL } from 'drizzle-orm';
import {
  diningTables,
  kitchenItems,
  kitchenStations,
  menuItems,
  menuItemStations,
  orderItemAddons,
  orderItems,
  orders,
} from '../../db/schema';
import { qualified } from '../../db/schema/helpers';
import type { TenantDb } from '../../db/tenant';

const idsIn = (ids: string[]) => sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;

// ---------------------------------------------------------------- stations

/** An outlet's stations with how many dishes are routed there and items still open. */
export function listStations(tdb: TenantDb, branchId: string, includeArchived = false) {
  return tdb.db
    .select({
      station: kitchenStations,
      routedItems: sql<number>`(SELECT count(*) FROM ${menuItemStations} r
        WHERE r.station_id = ${qualified(kitchenStations.id)}
          AND r.tenant_id = ${qualified(kitchenStations.tenantId)})`,
      openItems: sql<number>`(SELECT count(*) FROM ${kitchenItems} k
        WHERE k.station_id = ${qualified(kitchenStations.id)}
          AND k.tenant_id = ${qualified(kitchenStations.tenantId)}
          AND k.status <> 'served')`,
    })
    .from(kitchenStations)
    .where(
      tdb.scope(
        kitchenStations.tenantId,
        eq(kitchenStations.branchId, branchId),
        includeArchived ? undefined : eq(kitchenStations.status, 'active'),
      ),
    )
    .orderBy(asc(kitchenStations.status), asc(kitchenStations.name))
    .all();
}

export function findStation(tdb: TenantDb, id: string) {
  return tdb.db
    .select()
    .from(kitchenStations)
    .where(tdb.scope(kitchenStations.tenantId, eq(kitchenStations.id, id)))
    .get();
}

export async function countActive(tdb: TenantDb, branchId: string) {
  const row = await tdb.db
    .select({ n: sql<number>`count(*)` })
    .from(kitchenStations)
    .where(
      tdb.scope(
        kitchenStations.tenantId,
        eq(kitchenStations.branchId, branchId),
        eq(kitchenStations.status, 'active'),
      ),
    )
    .get();
  return row?.n ?? 0;
}

export async function hasDefault(tdb: TenantDb, branchId: string) {
  const row = await tdb.db
    .select({ id: kitchenStations.id })
    .from(kitchenStations)
    .where(
      tdb.scope(
        kitchenStations.tenantId,
        eq(kitchenStations.branchId, branchId),
        eq(kitchenStations.isDefault, true),
      ),
    )
    .get();
  return row !== undefined;
}

export function insertStation(
  tdb: TenantDb,
  row: { id: string; branchId: string; name: string; isDefault: boolean; now: number },
) {
  return tdb.db.insert(kitchenStations).values({
    id: row.id,
    tenantId: tdb.tenantId,
    branchId: row.branchId,
    name: row.name,
    isDefault: row.isDefault,
    status: 'active',
    archivedAt: null,
    createdAt: row.now,
    updatedAt: row.now,
  });
}

/** Takes the default mark off the outlet's other stations (run before setting a new one). */
export function clearDefault(tdb: TenantDb, branchId: string, exceptId: string, now: number) {
  return tdb.db
    .update(kitchenStations)
    .set({ isDefault: false, updatedAt: now })
    .where(
      tdb.scope(
        kitchenStations.tenantId,
        eq(kitchenStations.branchId, branchId),
        eq(kitchenStations.isDefault, true),
        ne(kitchenStations.id, exceptId),
      ),
    );
}

export function updateStation(
  tdb: TenantDb,
  id: string,
  values: { name?: string; isDefault?: boolean },
  now: number,
) {
  return tdb.db
    .update(kitchenStations)
    .set({ ...values, updatedAt: now })
    .where(
      tdb.scope(
        kitchenStations.tenantId,
        eq(kitchenStations.id, id),
        eq(kitchenStations.status, 'active'),
      ),
    );
}

export function archiveStation(tdb: TenantDb, id: string, now: number) {
  return tdb.db
    .update(kitchenStations)
    .set({ status: 'archived', archivedAt: now, isDefault: false, updatedAt: now })
    .where(
      tdb.scope(
        kitchenStations.tenantId,
        eq(kitchenStations.id, id),
        eq(kitchenStations.status, 'active'),
      ),
    );
}

/** No item at the station is still in the kitchen (for a batch assertion before archiving). */
export function stationIdleSql(tdb: TenantDb, id: string): SQL {
  return sql`NOT EXISTS (SELECT 1 FROM ${kitchenItems} WHERE ${kitchenItems.tenantId} = ${tdb.tenantId}
    AND ${kitchenItems.stationId} = ${id} AND ${kitchenItems.status} <> 'served')`;
}

// ---------------------------------------------------------------- routes

export function listRoutes(tdb: TenantDb, branchId: string) {
  return tdb.db
    .select({ itemId: menuItemStations.menuItemId, stationId: menuItemStations.stationId })
    .from(menuItemStations)
    .where(tdb.scope(menuItemStations.tenantId, eq(menuItemStations.branchId, branchId)))
    .all();
}

export function setRoute(
  tdb: TenantDb,
  route: { branchId: string; itemId: string; stationId: string },
  now: number,
) {
  return tdb.db
    .insert(menuItemStations)
    .values({
      tenantId: tdb.tenantId,
      branchId: route.branchId,
      menuItemId: route.itemId,
      stationId: route.stationId,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [menuItemStations.menuItemId, menuItemStations.branchId],
      set: { stationId: route.stationId, updatedAt: now },
    });
}

export function removeRoute(tdb: TenantDb, branchId: string, itemId: string) {
  return tdb.db
    .delete(menuItemStations)
    .where(
      tdb.scope(
        menuItemStations.tenantId,
        eq(menuItemStations.branchId, branchId),
        eq(menuItemStations.menuItemId, itemId),
      ),
    );
}

export function removeRoutesTo(tdb: TenantDb, stationId: string) {
  return tdb.db
    .delete(menuItemStations)
    .where(tdb.scope(menuItemStations.tenantId, eq(menuItemStations.stationId, stationId)));
}

/** Which of these dishes belong to the restaurant. */
export function existingItems(tdb: TenantDb, itemIds: string[]) {
  return tdb.db
    .select({ id: menuItems.id })
    .from(menuItems)
    .where(tdb.scope(menuItems.tenantId, inArray(menuItems.id, itemIds)))
    .all();
}

// ---------------------------------------------------------------- kitchen items

/**
 * Sends a confirmed order's lines to the kitchen: one item per line, at the dish's station
 * in the order's outlet (its route if that station is active, else the outlet's default
 * station, else none). Selects nothing unless the order is confirmed when the batch runs, so
 * it can follow an insert whose status SQL decided, and a line is never queued twice (the
 * order line is the key).
 */
export function queueOrder(tdb: TenantDb, orderId: string, now: number) {
  const station = sql`COALESCE(
    (SELECT r.station_id FROM ${menuItemStations} r
       JOIN ${kitchenStations} s ON s.id = r.station_id AND s.tenant_id = r.tenant_id
     WHERE r.tenant_id = o.tenant_id AND r.branch_id = o.branch_id
       AND r.menu_item_id = oi.menu_item_id AND s.status = 'active'),
    (SELECT s.id FROM ${kitchenStations} s
     WHERE s.tenant_id = o.tenant_id AND s.branch_id = o.branch_id
       AND s.is_default = 1 AND s.status = 'active'))`;
  // Columns in schema order (Drizzle names them all for INSERT … SELECT).
  return tdb.db.insert(kitchenItems).select(
    sql`SELECT oi.id, oi.tenant_id, o.branch_id, o.id, ${station}, 'queued',
        ${now}, NULL, NULL, NULL, ${now}, NULL, 1
      FROM ${orderItems} oi
      JOIN ${orders} o ON o.id = oi.order_id AND o.tenant_id = oi.tenant_id
      WHERE o.tenant_id = ${tdb.tenantId} AND o.id = ${orderId} AND o.status = 'confirmed'`,
  );
}

/** Kitchen items by order line id, with what the step change needs to know. */
export function findItems(tdb: TenantDb, ids: string[]) {
  return tdb.db
    .select({
      item: kitchenItems,
      number: orders.number,
      diningSessionId: orders.diningSessionId,
      tableCode: diningTables.code,
    })
    .from(kitchenItems)
    .innerJoin(
      orders,
      and(eq(orders.id, kitchenItems.orderId), eq(orders.tenantId, kitchenItems.tenantId)),
    )
    .innerJoin(
      diningTables,
      and(eq(diningTables.id, orders.tableId), eq(diningTables.tenantId, orders.tenantId)),
    )
    .where(tdb.scope(kitchenItems.tenantId, sql`${kitchenItems.orderItemId} IN ${idsIn(ids)}`))
    .all();
}

/** True while every one of these items is still at `from` (for a batch assertion). */
export function allAtSql(tdb: TenantDb, ids: string[], from: KitchenItemStatus): SQL {
  return sql`(SELECT count(*) FROM ${kitchenItems} WHERE ${kitchenItems.tenantId} = ${tdb.tenantId}
    AND ${kitchenItems.orderItemId} IN ${idsIn(ids)} AND ${kitchenItems.status} = ${from}) = ${ids.length}`;
}

/** The time column a step sets going forward, and clears going back. */
const STEP_COLUMN = {
  preparing: kitchenItems.startedAt,
  ready: kitchenItems.readyAt,
  served: kitchenItems.servedAt,
} as const;

/** Moves the items one step; conditional on each still being at `from`. */
export function moveItems(
  tdb: TenantDb,
  ids: string[],
  from: KitchenItemStatus,
  to: KitchenItemStatus,
  direction: 'forward' | 'back',
  userId: string,
  now: number,
) {
  const stepped = direction === 'forward' ? to : from;
  const column = stepped === 'queued' ? null : STEP_COLUMN[stepped];
  const times =
    column === kitchenItems.startedAt
      ? { startedAt: direction === 'forward' ? now : null }
      : column === kitchenItems.readyAt
        ? { readyAt: direction === 'forward' ? now : null }
        : column === kitchenItems.servedAt
          ? { servedAt: direction === 'forward' ? now : null }
          : {};
  return tdb.db
    .update(kitchenItems)
    .set({
      status: to,
      ...times,
      updatedAt: now,
      updatedByUserId: userId,
      version: sql`${kitchenItems.version} + 1`,
    })
    .where(
      tdb.scope(
        kitchenItems.tenantId,
        sql`${kitchenItems.orderItemId} IN ${idsIn(ids)}`,
        eq(kitchenItems.status, from),
      ),
    );
}

export type KitchenFilter = { kind: 'all' } | { kind: 'none' } | { kind: 'station'; id: string };

/** Items of an outlet not yet served, oldest first, with their order and line. */
export function openItems(tdb: TenantDb, branchId: string, filter: KitchenFilter, limit: number) {
  return (
    tdb.db
      .select({
        item: kitchenItems,
        line: {
          itemName: orderItems.itemName,
          variantName: orderItems.variantName,
          foodType: orderItems.foodType,
          quantity: orderItems.quantity,
          note: orderItems.note,
          lineNumber: orderItems.lineNumber,
        },
        order: {
          number: orders.number,
          note: orders.note,
          guestName: orders.guestName,
          decidedAt: orders.decidedAt,
          source: orders.source,
          fulfilment: orders.fulfilment,
          platformName: orders.platformName,
          externalOrderId: orders.externalOrderId,
          customerName: orders.customerName,
        },
        tableCode: diningTables.code,
      })
      .from(kitchenItems)
      .innerJoin(
        orderItems,
        and(
          eq(orderItems.id, kitchenItems.orderItemId),
          eq(orderItems.tenantId, kitchenItems.tenantId),
        ),
      )
      .innerJoin(
        orders,
        and(eq(orders.id, kitchenItems.orderId), eq(orders.tenantId, kitchenItems.tenantId)),
      )
      // Platform orders have no table (D-215).
      .leftJoin(
        diningTables,
        and(eq(diningTables.id, orders.tableId), eq(diningTables.tenantId, orders.tenantId)),
      )
      .where(
        tdb.scope(
          kitchenItems.tenantId,
          eq(kitchenItems.branchId, branchId),
          ne(kitchenItems.status, 'served'),
          // A cancelled platform order's dishes leave the kitchen screen.
          ne(orders.status, 'cancelled'),
          filter.kind === 'none'
            ? sql`${kitchenItems.stationId} IS NULL`
            : filter.kind === 'station'
              ? eq(kitchenItems.stationId, filter.id)
              : undefined,
        ),
      )
      .orderBy(asc(kitchenItems.queuedAt), asc(orders.number), asc(orderItems.lineNumber))
      .limit(limit)
      .all()
  );
}

/** Add-on names of these order lines, in the order they were chosen. */
export function addonNames(tdb: TenantDb, lineIds: string[]) {
  if (lineIds.length === 0) return Promise.resolve([]);
  return tdb.db
    .select({ lineId: orderItemAddons.orderItemId, name: orderItemAddons.optionName })
    .from(orderItemAddons)
    .where(
      tdb.scope(orderItemAddons.tenantId, sql`${orderItemAddons.orderItemId} IN ${idsIn(lineIds)}`),
    )
    .orderBy(asc(orderItemAddons.orderItemId), asc(orderItemAddons.sortOrder))
    .all();
}
