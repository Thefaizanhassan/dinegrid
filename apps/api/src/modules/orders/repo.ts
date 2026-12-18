import type {
  Fulfilment,
  KitchenItemStatus,
  OrderSource,
  OrderStatus,
  PlatformPaymentStatus,
} from '@dinegrid/shared';
import { and, asc, desc, eq, getTableColumns, gte, inArray, lte, sql, type SQL } from 'drizzle-orm';
import {
  addonGroups,
  diningTables,
  guestSessions,
  idempotencyKeys,
  kitchenItems,
  menuItemAddonGroups,
  menuItemOutlets,
  menuItems,
  orderItemAddons,
  orderItems,
  orders,
  users,
  type NewOrder,
  type OrderItem,
  type OrderItemAddon,
} from '../../db/schema';
import type { TenantDb } from '../../db/tenant';

// ---------------------------------------------------------------- menu change guard

export type MenuVersions = {
  items: { id: string; version: number }[];
  groups: { id: string; version: number }[];
};

/**
 * Versions of the ordered items and of the add-on groups they offer, read **before** the
 * menu is priced: if anything changes after this read, the guard below fails.
 */
export async function menuVersions(tdb: TenantDb, itemIds: string[]): Promise<MenuVersions> {
  const [items, groups] = await Promise.all([
    tdb.db
      .select({ id: menuItems.id, version: menuItems.version })
      .from(menuItems)
      .where(tdb.scope(menuItems.tenantId, inArray(menuItems.id, itemIds)))
      .all(),
    tdb.db
      .selectDistinct({ id: addonGroups.id, version: addonGroups.version })
      .from(addonGroups)
      .innerJoin(
        menuItemAddonGroups,
        and(
          eq(menuItemAddonGroups.groupId, addonGroups.id),
          eq(menuItemAddonGroups.tenantId, addonGroups.tenantId),
        ),
      )
      .where(tdb.scope(addonGroups.tenantId, inArray(menuItemAddonGroups.itemId, itemIds)))
      .all(),
  ]);
  return { items, groups };
}

/**
 * True while the ordered items and their add-on groups are still at the versions read
 * (prices, sizes and add-ons unchanged), still active, and none is sold out or hidden in
 * the outlet. Checked inside the order's batch.
 */
export function menuUnchangedSql(tdb: TenantDb, branchId: string, v: MenuVersions): SQL {
  // Each list is one JSON value ([[id, version], ...]): one bound value whatever its size.
  const sameVersion = (table: typeof menuItems | typeof addonGroups, rows: MenuVersions['items']) =>
    sql`(SELECT count(*) FROM ${table} JOIN json_each(${JSON.stringify(rows.map((r) => [r.id, r.version]))}) j
      ON ${table.id} = json_extract(j.value, '$[0]') AND ${table.version} = json_extract(j.value, '$[1]')
      WHERE ${table.tenantId} = ${tdb.tenantId} AND ${table.status} = 'active') = ${rows.length}`;
  return sql`${sameVersion(menuItems, v.items)} AND ${sameVersion(addonGroups, v.groups)}
    AND NOT EXISTS (SELECT 1 FROM ${menuItemOutlets}
      WHERE ${menuItemOutlets.tenantId} = ${tdb.tenantId}
        AND ${menuItemOutlets.branchId} = ${branchId}
        AND ${menuItemOutlets.itemId} IN (SELECT value FROM json_each(${JSON.stringify(v.items.map((i) => i.id))})))`;
}

/** True while the guest still has their place (for a batch assertion). */
export function guestActiveSql(tdb: TenantDb, guestId: string): SQL {
  return sql`EXISTS (SELECT 1 FROM ${guestSessions} WHERE ${guestSessions.tenantId} = ${tdb.tenantId}
    AND ${guestSessions.id} = ${guestId} AND ${guestSessions.endedAt} IS NULL)`;
}

// ---------------------------------------------------------------- idempotency keys

export function findKey(tdb: TenantDb, scope: string, key: string) {
  return tdb.db
    .select()
    .from(idempotencyKeys)
    .where(
      tdb.scope(
        idempotencyKeys.tenantId,
        eq(idempotencyKeys.scope, scope),
        eq(idempotencyKeys.key, key),
      ),
    )
    .get();
}

/** Drops this key if it has expired, so it can be used again. */
export function dropExpiredKey(tdb: TenantDb, scope: string, key: string, now: number) {
  return tdb.db
    .delete(idempotencyKeys)
    .where(
      tdb.scope(
        idempotencyKeys.tenantId,
        eq(idempotencyKeys.scope, scope),
        eq(idempotencyKeys.key, key),
        lte(idempotencyKeys.expiresAt, now),
      ),
    );
}

export function insertKey(
  tdb: TenantDb,
  row: Omit<typeof idempotencyKeys.$inferInsert, 'tenantId'>,
) {
  return tdb.db.insert(idempotencyKeys).values(tdb.row<typeof idempotencyKeys.$inferInsert>(row));
}

// ---------------------------------------------------------------- orders

/**
 * Inserts a new order with the outlet's next number (batches run one at a time).
 * `autoConfirm` (SQL, 1 or 0, read inside the batch): the outlet confirms phone orders
 * automatically, so the order is stored confirmed, decided when placed, by nobody.
 */
export function insertOrder(
  tdb: TenantDb,
  row: Omit<
    NewOrder,
    | 'tenantId'
    | 'number'
    | 'status'
    | 'decidedAt'
    | 'decidedByUserId'
    | 'autoConfirmed'
    | 'source'
    | 'fulfilment'
  >,
  autoConfirm: SQL,
) {
  return tdb.db.insert(orders).values({
    ...tdb.row<NewOrder>({
      ...row,
      number: 0,
      status: 'placed',
      source: 'dinegrid',
      fulfilment: 'dine_in',
    }),
    number: sql`(SELECT coalesce(max(${orders.number}), 0) + 1 FROM ${orders}
      WHERE ${orders.branchId} = ${row.branchId})`,
    status: sql`CASE WHEN ${autoConfirm} THEN 'confirmed' ELSE 'placed' END`,
    decidedAt: sql`CASE WHEN ${autoConfirm} THEN ${row.placedAt} END`,
    autoConfirmed: sql`${autoConfirm}`,
  });
}

/** How many of an outlet's orders were placed since `since`, by outcome. */
export async function countsSince(tdb: TenantDb, branchId: string, since: number) {
  const row = await tdb.db
    .select({
      orders: sql<number>`count(*)`,
      confirmed: sql<number>`coalesce(sum(${orders.status} = 'confirmed'), 0)`,
      confirmedAutomatically: sql<number>`coalesce(sum(${orders.autoConfirmed}), 0)`,
      rejected: sql<number>`coalesce(sum(${orders.status} = 'rejected'), 0)`,
      cancelled: sql<number>`coalesce(sum(${orders.status} = 'cancelled'), 0)`,
      fromPlatforms: sql<number>`coalesce(sum(${orders.externalOrderId} IS NOT NULL), 0)`,
    })
    .from(orders)
    .where(tdb.scope(orders.tenantId, eq(orders.branchId, branchId), gte(orders.placedAt, since)))
    .get();
  return (
    row ?? {
      orders: 0,
      confirmed: 0,
      confirmedAutomatically: 0,
      rejected: 0,
      cancelled: 0,
      fromPlatforms: 0,
    }
  );
}

export type LineRow = Omit<typeof orderItems.$inferInsert, 'tenantId'>;
export type AddonRow = Omit<typeof orderItemAddons.$inferInsert, 'tenantId'>;

/**
 * Inserts all lines in one statement from one JSON value: an order can have 30 lines, and
 * a row-per-value insert would pass D1's limit of 100 bound values per statement.
 */
export function insertLines(tdb: TenantDb, rows: LineRow[]) {
  const json = JSON.stringify(rows);
  const f = (name: string) => sql.raw(`json_extract(j.value, '$.${name}')`);
  // Values in the table's column order (Drizzle names every column of the table).
  return tdb.db.insert(orderItems)
    .select(sql`SELECT ${f('id')}, ${tdb.tenantId}, ${f('orderId')}, ${f('lineNumber')}, ${f('menuItemId')},
      ${f('variantId')}, ${f('platformItemRef')}, ${f('itemName')}, ${f('variantName')}, ${f('foodType')}, ${f('quantity')},
      ${f('unitPriceMinor')}, ${f('taxRateBps')}, ${f('subtotalMinor')}, ${f('taxMinor')},
      ${f('totalMinor')}, ${f('note')}
    FROM json_each(${json}) j`);
}

/** Inserts all add-ons of an order in one statement (see insertLines). */
export function insertAddons(tdb: TenantDb, rows: AddonRow[]) {
  const json = JSON.stringify(rows);
  const f = (name: string) => sql.raw(`json_extract(j.value, '$.${name}')`);
  return tdb.db.insert(orderItemAddons)
    .select(sql`SELECT ${f('id')}, ${tdb.tenantId}, ${f('orderItemId')}, ${f('optionId')}, ${f('groupName')},
      ${f('optionName')}, ${f('priceMinor')}, ${f('foodType')}, ${f('sortOrder')}
    FROM json_each(${json}) j`);
}

function selectOrders(tdb: TenantDb) {
  return (
    tdb.db
      .select({
        order: orders,
        tableCode: diningTables.code,
        decidedByName: users.displayName,
      })
      .from(orders)
      // Platform orders have no table (D-215).
      .leftJoin(
        diningTables,
        and(eq(diningTables.id, orders.tableId), eq(diningTables.tenantId, orders.tenantId)),
      )
      .leftJoin(users, eq(users.id, orders.decidedByUserId))
  );
}

/**
 * Inserts an order a member of staff took at the table (Task 4.1): confirmed by them as
 * they send it, with the outlet's next number.
 */
export function insertStaffOrder(
  tdb: TenantDb,
  row: Omit<
    NewOrder,
    | 'tenantId'
    | 'number'
    | 'status'
    | 'decidedAt'
    | 'decidedByUserId'
    | 'autoConfirmed'
    | 'guestSessionId'
    | 'guestNumber'
    | 'guestName'
    | 'takenByUserId'
    | 'source'
    | 'fulfilment'
  > & { takenByUserId: string },
) {
  return tdb.db.insert(orders).values({
    ...tdb.row<NewOrder>({
      ...row,
      source: 'staff',
      fulfilment: 'dine_in',
      number: 0,
      status: 'confirmed',
      decidedAt: row.placedAt,
      decidedByUserId: row.takenByUserId,
      autoConfirmed: false,
      guestSessionId: null,
      guestNumber: null,
      guestName: null,
    }),
    number: sql`(SELECT coalesce(max(${orders.number}), 0) + 1 FROM ${orders}
      WHERE ${orders.branchId} = ${row.branchId})`,
  });
}

export type OrderRow = NonNullable<Awaited<ReturnType<typeof findOrder>>>;

export function findOrder(tdb: TenantDb, id: string) {
  return selectOrders(tdb)
    .where(tdb.scope(orders.tenantId, eq(orders.id, id)))
    .get();
}

/** Orders of a sitting, oldest first. */
export function sessionOrders(tdb: TenantDb, diningSessionId: string) {
  return selectOrders(tdb)
    .where(tdb.scope(orders.tenantId, eq(orders.diningSessionId, diningSessionId)))
    .orderBy(asc(orders.placedAt), asc(orders.number))
    .all();
}

/**
 * An outlet's orders: new ones oldest first (the order they should be dealt with),
 * others newest first.
 */
export function branchOrders(
  tdb: TenantDb,
  branchId: string,
  status: OrderStatus | null,
  limit: number,
  filter: { source?: OrderSource | undefined; fulfilment?: Fulfilment | undefined } = {},
) {
  return selectOrders(tdb)
    .where(
      tdb.scope(
        orders.tenantId,
        eq(orders.branchId, branchId),
        status === null ? undefined : eq(orders.status, status),
        filter.source === undefined ? undefined : eq(orders.source, filter.source),
        filter.fulfilment === undefined ? undefined : eq(orders.fulfilment, filter.fulfilment),
      ),
    )
    .orderBy(
      ...(status === 'placed'
        ? [asc(orders.placedAt), asc(orders.number)]
        : [desc(orders.placedAt), desc(orders.number)]),
    )
    .limit(limit)
    .all();
}

/**
 * Lines and add-ons of the given orders. Ids go in a JSON array (one bound value), so any
 * number of orders stays within D1's limit of 100 bound values per statement.
 */
/** An order line with where it stands in the kitchen (null until the order is confirmed). */
export type LineWithKitchen = OrderItem & { kitchenStatus: KitchenItemStatus | null };

export async function linesOf(
  tdb: TenantDb,
  orderIds: string[],
): Promise<{ lines: LineWithKitchen[]; addons: OrderItemAddon[] }> {
  if (orderIds.length === 0) return { lines: [], addons: [] };
  const ids = sql`(SELECT value FROM json_each(${JSON.stringify(orderIds)}))`;
  const [lines, addons] = await Promise.all([
    tdb.db
      .select({ ...getTableColumns(orderItems), kitchenStatus: kitchenItems.status })
      .from(orderItems)
      .leftJoin(
        kitchenItems,
        and(
          eq(kitchenItems.orderItemId, orderItems.id),
          eq(kitchenItems.tenantId, orderItems.tenantId),
        ),
      )
      .where(tdb.scope(orderItems.tenantId, sql`${orderItems.orderId} IN ${ids}`))
      .orderBy(asc(orderItems.orderId), asc(orderItems.lineNumber))
      .all(),
    tdb.db
      .select({ addon: orderItemAddons, orderId: orderItems.orderId })
      .from(orderItemAddons)
      .innerJoin(
        orderItems,
        and(
          eq(orderItems.id, orderItemAddons.orderItemId),
          eq(orderItems.tenantId, orderItemAddons.tenantId),
        ),
      )
      .where(tdb.scope(orderItemAddons.tenantId, sql`${orderItems.orderId} IN ${ids}`))
      .orderBy(asc(orderItemAddons.orderItemId), asc(orderItemAddons.sortOrder))
      .all(),
  ]);
  return { lines, addons: addons.map((a) => a.addon) };
}

/** True while the order waits for staff (for a batch assertion). */
export function isPlacedSql(tdb: TenantDb, id: string): SQL {
  return sql`EXISTS (SELECT 1 FROM ${orders} WHERE ${orders.tenantId} = ${tdb.tenantId}
    AND ${orders.id} = ${id} AND ${orders.status} = 'placed')`;
}

/** Staff decide a new order; conditional on it still waiting. */
export function decide(
  tdb: TenantDb,
  id: string,
  decision:
    | { status: 'confirmed'; userId: string; now: number }
    | { status: 'rejected'; userId: string; now: number; reason: string },
) {
  return tdb.db
    .update(orders)
    .set({
      status: decision.status,
      decidedAt: decision.now,
      decidedByUserId: decision.userId,
      rejectReason: decision.status === 'rejected' ? decision.reason : null,
      version: sql`${orders.version} + 1`,
    })
    .where(tdb.scope(orders.tenantId, eq(orders.id, id), eq(orders.status, 'placed')));
}

// ---------------------------------------------------------------- platform orders (D-215)

/**
 * Inserts a platform order with the outlet's next number. Typed in by staff: confirmed by
 * them as they save it. Sent by an integration: waiting for staff.
 */
export function insertPlatformOrder(
  tdb: TenantDb,
  row: Omit<
    NewOrder,
    | 'tenantId'
    | 'number'
    | 'status'
    | 'decidedAt'
    | 'decidedByUserId'
    | 'autoConfirmed'
    | 'tableId'
    | 'diningSessionId'
    | 'guestSessionId'
    | 'guestNumber'
    | 'guestName'
    | 'taxInclusive'
  >,
) {
  const staff = row.takenByUserId ?? null;
  return tdb.db.insert(orders).values({
    ...tdb.row<NewOrder>({
      ...row,
      number: 0,
      status: staff ? 'confirmed' : 'placed',
      decidedAt: staff ? row.placedAt : null,
      decidedByUserId: staff,
      autoConfirmed: false,
      taxInclusive: false,
      tableId: null,
      diningSessionId: null,
      guestSessionId: null,
      guestNumber: null,
      guestName: null,
    }),
    number: sql`(SELECT coalesce(max(${orders.number}), 0) + 1 FROM ${orders}
      WHERE ${orders.branchId} = ${row.branchId})`,
  });
}

/** The order already recorded for this platform order id, if any. */
export function findExternal(
  tdb: TenantDb,
  source: OrderSource,
  platformName: string,
  externalOrderId: string,
) {
  return tdb.db
    .select({ id: orders.id, number: orders.number, branchId: orders.branchId })
    .from(orders)
    .where(
      tdb.scope(
        orders.tenantId,
        eq(orders.source, source),
        eq(orders.platformName, platformName),
        eq(orders.externalOrderId, externalOrderId),
      ),
    )
    .get();
}

/** A platform order is called off; conditional on it not being called off or turned down yet. */
export function cancel(tdb: TenantDb, id: string, reason: string, now: number) {
  return tdb.db
    .update(orders)
    .set({
      status: 'cancelled',
      cancelledAt: now,
      cancelReason: reason,
      version: sql`${orders.version} + 1`,
    })
    .where(
      tdb.scope(
        orders.tenantId,
        eq(orders.id, id),
        sql`${orders.externalOrderId} IS NOT NULL`,
        inArray(orders.status, ['placed', 'confirmed']),
      ),
    );
}

/** True while a platform order can still be called off (for a batch assertion). */
export function isCancellableSql(tdb: TenantDb, id: string): SQL {
  return sql`EXISTS (SELECT 1 FROM ${orders} WHERE ${orders.tenantId} = ${tdb.tenantId}
    AND ${orders.id} = ${id} AND ${orders.externalOrderId} IS NOT NULL
    AND ${orders.status} IN ('placed', 'confirmed'))`;
}

export function setPaymentStatus(tdb: TenantDb, id: string, status: PlatformPaymentStatus) {
  return tdb.db
    .update(orders)
    .set({ paymentStatus: status, version: sql`${orders.version} + 1` })
    .where(
      tdb.scope(orders.tenantId, eq(orders.id, id), sql`${orders.externalOrderId} IS NOT NULL`),
    );
}
