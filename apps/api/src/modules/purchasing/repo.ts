import type { IngredientStatus, PurchaseOrderStatus } from '@dinegrid/shared';
import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import {
  ingredients,
  purchaseOrderLines,
  purchaseOrders,
  purchaseReceipts,
  stockMovements,
  suppliers,
  users,
} from '../../db/schema';
import type { TenantDb } from '../../db/tenant';

// ---------------------------------------------------------------- suppliers

export function listSuppliers(tdb: TenantDb, status: IngredientStatus) {
  return tdb.db
    .select()
    .from(suppliers)
    .where(tdb.scope(suppliers.tenantId, eq(suppliers.status, status)))
    .orderBy(sql`lower(${suppliers.name})`)
    .all();
}

export function findSupplier(tdb: TenantDb, id: string) {
  return tdb.db
    .select()
    .from(suppliers)
    .where(tdb.scope(suppliers.tenantId, eq(suppliers.id, id)))
    .get();
}

export async function countActiveSuppliers(tdb: TenantDb): Promise<number> {
  const row = await tdb.db
    .select({ n: sql<number>`count(*)` })
    .from(suppliers)
    .where(tdb.scope(suppliers.tenantId, eq(suppliers.status, 'active')))
    .get();
  return row?.n ?? 0;
}

type SupplierValues = { name: string; phoneE164: string | null; note: string | null };

export function insertSupplier(tdb: TenantDb, id: string, values: SupplierValues, now: number) {
  return tdb.db.insert(suppliers).values(
    tdb.row<typeof suppliers.$inferInsert>({
      id,
      ...values,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    }),
  );
}

export function updateSupplier(
  tdb: TenantDb,
  id: string,
  values: Partial<SupplierValues> & { status?: IngredientStatus },
  now: number,
) {
  return tdb.db
    .update(suppliers)
    .set({ ...values, updatedAt: now })
    .where(tdb.scope(suppliers.tenantId, eq(suppliers.id, id)));
}

/** For a batch assertion: the supplier is in use. */
export function supplierActive(tdb: TenantDb, id: string): SQL {
  return sql`EXISTS (SELECT 1 FROM ${suppliers} WHERE ${suppliers.tenantId} = ${tdb.tenantId}
    AND ${suppliers.id} = ${id} AND ${suppliers.status} = 'active')`;
}

// ---------------------------------------------------------------- purchase orders

/** The outlet's newest orders with their supplier, line count and exact amount × 1,000. */
export function listOrders(tdb: TenantDb, branchId: string, open: boolean, limit: number) {
  return tdb.db
    .select({
      order: purchaseOrders,
      supplier: suppliers,
      lineCount: sql<number>`count(*)`,
      amount: sql<number>`sum((${purchaseOrderLines.quantity}
        * ${purchaseOrderLines.costPer1000Minor} + 500) / 1000)`,
    })
    .from(purchaseOrders)
    .innerJoin(
      suppliers,
      and(
        eq(suppliers.id, purchaseOrders.supplierId),
        eq(suppliers.tenantId, purchaseOrders.tenantId),
      ),
    )
    .innerJoin(
      purchaseOrderLines,
      and(
        eq(purchaseOrderLines.purchaseOrderId, purchaseOrders.id),
        eq(purchaseOrderLines.tenantId, purchaseOrders.tenantId),
      ),
    )
    .where(
      tdb.scope(
        purchaseOrders.tenantId,
        eq(purchaseOrders.branchId, branchId),
        open ? inArray(purchaseOrders.status, ['draft', 'sent', 'part_received']) : undefined,
      ),
    )
    .groupBy(purchaseOrders.id)
    .orderBy(desc(purchaseOrders.number))
    .limit(limit)
    .all();
}

export function findOrder(tdb: TenantDb, id: string) {
  return tdb.db
    .select({ order: purchaseOrders, supplier: suppliers, by: users.displayName })
    .from(purchaseOrders)
    .innerJoin(
      suppliers,
      and(
        eq(suppliers.id, purchaseOrders.supplierId),
        eq(suppliers.tenantId, purchaseOrders.tenantId),
      ),
    )
    .leftJoin(users, eq(users.id, purchaseOrders.createdByUserId))
    .where(tdb.scope(purchaseOrders.tenantId, eq(purchaseOrders.id, id)))
    .get();
}

export function linesOf(tdb: TenantDb, orderId: string) {
  return tdb.db
    .select({ line: purchaseOrderLines, ingredient: ingredients })
    .from(purchaseOrderLines)
    .innerJoin(
      ingredients,
      and(
        eq(ingredients.id, purchaseOrderLines.ingredientId),
        eq(ingredients.tenantId, purchaseOrderLines.tenantId),
      ),
    )
    .where(tdb.scope(purchaseOrderLines.tenantId, eq(purchaseOrderLines.purchaseOrderId, orderId)))
    .orderBy(asc(purchaseOrderLines.sortOrder))
    .all();
}

/** The order's deliveries, oldest first, one row per ingredient received. */
export function receiptsOf(tdb: TenantDb, orderId: string) {
  return tdb.db
    .select({
      receipt: purchaseReceipts,
      by: users.displayName,
      movement: stockMovements,
      ingredient: ingredients,
    })
    .from(purchaseReceipts)
    .innerJoin(
      stockMovements,
      and(
        eq(stockMovements.kind, 'receipt'),
        eq(stockMovements.sourceId, purchaseReceipts.id),
        eq(stockMovements.tenantId, purchaseReceipts.tenantId),
      ),
    )
    .innerJoin(
      ingredients,
      and(
        eq(ingredients.id, stockMovements.ingredientId),
        eq(ingredients.tenantId, stockMovements.tenantId),
      ),
    )
    .leftJoin(users, eq(users.id, purchaseReceipts.receivedByUserId))
    .where(tdb.scope(purchaseReceipts.tenantId, eq(purchaseReceipts.purchaseOrderId, orderId)))
    .orderBy(asc(purchaseReceipts.id), asc(stockMovements.id))
    .all();
}

/** A draft with the restaurant's next number, read inside the batch. */
export function insertOrder(
  tdb: TenantDb,
  values: {
    id: string;
    branchId: string;
    supplierId: string;
    note: string | null;
    userId: string;
    now: number;
  },
) {
  return tdb.db.insert(purchaseOrders).values({
    ...tdb.row<typeof purchaseOrders.$inferInsert>({
      id: values.id,
      branchId: values.branchId,
      supplierId: values.supplierId,
      number: 0,
      status: 'draft',
      note: values.note,
      createdByUserId: values.userId,
      createdAt: values.now,
      updatedAt: values.now,
    }),
    number: sql`(SELECT coalesce(max(${purchaseOrders.number}), 0) + 1 FROM ${purchaseOrders}
      WHERE ${purchaseOrders.tenantId} = ${tdb.tenantId})`,
  });
}

export function updateOrder(
  tdb: TenantDb,
  id: string,
  values: {
    supplierId?: string;
    note?: string | null;
    status?: PurchaseOrderStatus;
    sentAt?: number;
  },
  now: number,
) {
  return tdb.db
    .update(purchaseOrders)
    .set({ ...values, updatedAt: now })
    .where(tdb.scope(purchaseOrders.tenantId, eq(purchaseOrders.id, id)));
}

/** For a batch assertion: the order is still in one of these states. */
export function orderIs(tdb: TenantDb, id: string, statuses: readonly PurchaseOrderStatus[]): SQL {
  return sql`EXISTS (SELECT 1 FROM ${purchaseOrders}
    WHERE ${purchaseOrders.tenantId} = ${tdb.tenantId} AND ${purchaseOrders.id} = ${id}
      AND ${inArray(purchaseOrders.status, [...statuses])})`;
}

export function deleteLines(tdb: TenantDb, orderId: string) {
  return tdb.db
    .delete(purchaseOrderLines)
    .where(tdb.scope(purchaseOrderLines.tenantId, eq(purchaseOrderLines.purchaseOrderId, orderId)));
}

type Line = { ingredientId: string; quantity: number; costPer1000Minor: number };
const linesJson = (lines: readonly Line[]) =>
  JSON.stringify(lines.map((l) => ({ i: l.ingredientId, q: l.quantity, c: l.costPer1000Minor })));

export function insertLines(tdb: TenantDb, orderId: string, lines: readonly Line[]) {
  // Columns in table order; one bound value however many lines.
  return tdb.db.insert(purchaseOrderLines).select(
    sql`SELECT ${tdb.tenantId}, ${orderId}, json_extract(value, '$.i'), json_extract(value, '$.q'),
        json_extract(value, '$.c'), 0, key
      FROM json_each(${linesJson(lines)})`,
  );
}

/** For a batch assertion: every line delivered is on the order and no more than is still to come. */
export function linesOutstanding(tdb: TenantDb, orderId: string, lines: readonly Line[]): SQL {
  return sql`NOT EXISTS (SELECT 1 FROM json_each(${linesJson(lines)}) j
    LEFT JOIN ${purchaseOrderLines} l ON l.tenant_id = ${tdb.tenantId}
      AND l.purchase_order_id = ${orderId} AND l.ingredient_id = json_extract(j.value, '$.i')
    WHERE l.ingredient_id IS NULL
      OR l.received_quantity + json_extract(j.value, '$.q') > l.quantity)`;
}

export function insertReceipt(
  tdb: TenantDb,
  values: {
    id: string;
    purchaseOrderId: string;
    requestId: string;
    note: string | null;
    receivedByUserId: string;
    receivedAt: number;
  },
) {
  return tdb.db
    .insert(purchaseReceipts)
    .values(tdb.row<typeof purchaseReceipts.$inferInsert>(values));
}

export function findReceipt(tdb: TenantDb, requestId: string) {
  return tdb.db
    .select({ purchaseOrderId: purchaseReceipts.purchaseOrderId })
    .from(purchaseReceipts)
    .where(tdb.scope(purchaseReceipts.tenantId, eq(purchaseReceipts.requestId, requestId)))
    .get();
}

/** Adds what arrived to the lines, then sets the order received once nothing is to come. */
export function applyReceipt(tdb: TenantDb, orderId: string, lines: readonly Line[], now: number) {
  const json = linesJson(lines);
  return [
    tdb.db
      .update(purchaseOrderLines)
      .set({
        receivedQuantity: sql`${purchaseOrderLines.receivedQuantity} + (
          SELECT json_extract(j.value, '$.q') FROM json_each(${json}) j
          WHERE json_extract(j.value, '$.i') = ${purchaseOrderLines.ingredientId})`,
      })
      .where(
        tdb.scope(
          purchaseOrderLines.tenantId,
          eq(purchaseOrderLines.purchaseOrderId, orderId),
          sql`${purchaseOrderLines.ingredientId} IN (
            SELECT json_extract(value, '$.i') FROM json_each(${json}))`,
        ),
      ),
    tdb.db
      .update(purchaseOrders)
      .set({
        status: sql`CASE WHEN EXISTS (SELECT 1 FROM ${purchaseOrderLines} l
          WHERE l.tenant_id = ${tdb.tenantId} AND l.purchase_order_id = ${orderId}
            AND l.received_quantity < l.quantity) THEN 'part_received' ELSE 'received' END`,
        updatedAt: now,
      })
      .where(tdb.scope(purchaseOrders.tenantId, eq(purchaseOrders.id, orderId))),
  ] as const;
}
