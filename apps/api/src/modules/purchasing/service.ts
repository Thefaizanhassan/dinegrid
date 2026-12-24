import {
  formatQuantity,
  stockValueMinor,
  SUPPLIERS_MAX,
  type IngredientStatus,
  type PurchaseOrderDto,
  type PurchaseOrderInput,
  type PurchaseOrderStatus,
  type PurchaseOrderSummaryDto,
  type PurchaseReceiptDto,
  type PurchaseReceiptInput,
  type SupplierDto,
  type SupplierInput,
} from '@dinegrid/shared';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch } from '../../db/client';
import { constraintViolation, isUniqueViolation } from '../../db/errors';
import type { PurchaseOrder, Supplier } from '../../db/schema';
import type { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import { authorize } from '../../middleware/permissions';
import { auditEntry, type AuditActor } from '../audit/service';
import * as inventoryRepo from '../inventory/repo';
import { restaurantWide, stockBranch, userId } from '../inventory/service';
import { requireFeature } from '../subscriptions/service';
import * as repo from './repo';

/**
 * Suppliers and purchase orders (Task 5.5, D-234). Suppliers are shared by the restaurant,
 * like ingredients; a purchase order belongs to one outlet. Everything is behind the plan
 * feature `inventory`, seen with `inventory.view` and changed with `inventory.manage`.
 *
 * An order goes draft → sent → part received → received. Marking it sent records that the
 * restaurant sent it; DineGrid contacts no supplier. Each delivery adds stock, sets the
 * ingredient's cost to the weighted average and is recorded once per request.
 */

const ORDERS_PAGE = 100;

const toSupplier = (s: Supplier): SupplierDto => ({
  id: s.id,
  name: s.name,
  phone: s.phoneE164,
  note: s.note,
  status: s.status,
});

const nameTaken = () =>
  errors.validation([{ path: 'name', message: 'Another supplier already has this name' }]);

function isNameClash(error: unknown) {
  const v = constraintViolation(error);
  return v?.kind === 'unique' && v.target.includes('suppliers_tenant_name_unique');
}

async function supplierOf(tdb: TenantDb, id: string) {
  const row = isUuid(id) ? await repo.findSupplier(tdb, id) : undefined;
  if (!row) throw errors.notFound('Supplier');
  return row;
}

// ---------------------------------------------------------------- suppliers

export async function listSuppliers(
  tdb: TenantDb,
  ctx: TenantContext,
  status: IngredientStatus,
  now: number,
): Promise<{ suppliers: SupplierDto[] }> {
  await requireFeature(tdb, now, 'inventory');
  authorize(ctx, 'inventory.view');
  return { suppliers: (await repo.listSuppliers(tdb, status)).map(toSupplier) };
}

export async function createSupplier(
  tdb: TenantDb,
  ctx: TenantContext,
  input: SupplierInput,
  now: number,
  actor: AuditActor,
): Promise<SupplierDto> {
  await restaurantWide(tdb, ctx, now);
  if ((await repo.countActiveSuppliers(tdb)) >= SUPPLIERS_MAX) {
    throw errors.conflict(`A restaurant can have at most ${SUPPLIERS_MAX} suppliers`);
  }
  const id = newId();
  try {
    await runBatch(tdb.db, [
      repo.insertSupplier(
        tdb,
        id,
        { name: input.name, phoneE164: input.phone, note: input.note },
        now,
      ),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'supplier.created',
          entityType: 'supplier',
          entityId: id,
          data: { name: input.name },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isNameClash(error)) throw nameTaken();
    throw error;
  }
  return toSupplier(await supplierOf(tdb, id));
}

export async function updateSupplier(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  input: SupplierInput,
  now: number,
  actor: AuditActor,
): Promise<SupplierDto> {
  await restaurantWide(tdb, ctx, now);
  const current = await supplierOf(tdb, id);
  if (current.status !== 'active') throw errors.conflict('Restore this supplier first');
  const next = { name: input.name, phoneE164: input.phone, note: input.note };
  const changed = (['name', 'phoneE164', 'note'] as const).filter((k) => next[k] !== current[k]);
  if (changed.length === 0) return toSupplier(current);
  try {
    await runBatch(tdb.db, [
      repo.updateSupplier(tdb, id, next, now),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'supplier.updated',
          entityType: 'supplier',
          entityId: id,
          data: {
            name: next.name,
            changes: Object.fromEntries(
              changed.map((k) => [
                k === 'phoneE164' ? 'phone' : k,
                { from: current[k], to: next[k] },
              ]),
            ),
          },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isNameClash(error)) throw nameTaken();
    throw error;
  }
  return toSupplier(await supplierOf(tdb, id));
}

export async function setSupplierStatus(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  status: IngredientStatus,
  now: number,
  actor: AuditActor,
): Promise<SupplierDto> {
  await restaurantWide(tdb, ctx, now);
  const current = await supplierOf(tdb, id);
  if (current.status === status) return toSupplier(current);
  try {
    await runBatch(tdb.db, [
      repo.updateSupplier(tdb, id, { status }, now),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: status === 'archived' ? 'supplier.archived' : 'supplier.restored',
          entityType: 'supplier',
          entityId: id,
          data: { name: current.name },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isNameClash(error)) {
      throw errors.conflict('A supplier in use already has this name: rename one first');
    }
    throw error;
  }
  return toSupplier(await supplierOf(tdb, id));
}

// ---------------------------------------------------------------- purchase orders

function toSummary(
  order: PurchaseOrder,
  supplier: Supplier,
  lineCount: number,
  amountMinor: number,
): PurchaseOrderSummaryDto {
  return {
    id: order.id,
    branchId: order.branchId,
    number: order.number,
    status: order.status,
    supplier: { id: supplier.id, name: supplier.name, phone: supplier.phoneE164 },
    lineCount,
    amountMinor,
    createdAt: order.createdAt,
    sentAt: order.sentAt,
  };
}

/** The order, if this member may use its outlet; otherwise it does not exist for them. */
async function orderRow(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  permission: 'inventory.view' | 'inventory.manage',
  now: number,
) {
  await requireFeature(tdb, now, 'inventory');
  const row = isUuid(id) ? await repo.findOrder(tdb, id) : undefined;
  if (!row) throw errors.notFound('Purchase order');
  await stockBranch(tdb, ctx, row.order.branchId, permission, now);
  return row;
}

type OrderRow = Awaited<ReturnType<typeof orderRow>>;

async function toOrder(
  tdb: TenantDb,
  { order, supplier, by }: OrderRow,
): Promise<PurchaseOrderDto> {
  const [lines, received] = await Promise.all([
    repo.linesOf(tdb, order.id),
    repo.receiptsOf(tdb, order.id),
  ]);
  const receipts: PurchaseReceiptDto[] = [];
  for (const { receipt, by: receivedBy, movement: m, ingredient: i } of received) {
    let last = receipts.at(-1);
    if (last?.id !== receipt.id) {
      last = {
        id: receipt.id,
        receivedAt: receipt.receivedAt,
        by: receivedBy,
        note: receipt.note,
        amountMinor: 0,
        lines: [],
      };
      receipts.push(last);
    }
    last.amountMinor += stockValueMinor(m.quantity, m.costPer1000Minor);
    last.lines.push({
      ingredient: { id: i.id, name: i.name, unit: i.unit },
      quantity: m.quantity,
      costPer1000Minor: m.costPer1000Minor,
    });
  }
  const lineDtos = lines.map(({ line, ingredient: i }) => ({
    ingredient: { id: i.id, name: i.name, unit: i.unit },
    quantity: line.quantity,
    receivedQuantity: line.receivedQuantity,
    costPer1000Minor: line.costPer1000Minor,
    amountMinor: stockValueMinor(line.quantity, line.costPer1000Minor),
  }));
  return {
    ...toSummary(
      order,
      supplier,
      lineDtos.length,
      lineDtos.reduce((sum, l) => sum + l.amountMinor, 0),
    ),
    note: order.note,
    by,
    lines: lineDtos,
    receipts,
  };
}

export async function listOrders(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  open: boolean,
  now: number,
): Promise<{ orders: PurchaseOrderSummaryDto[] }> {
  await stockBranch(tdb, ctx, branchId, 'inventory.view', now);
  const rows = await repo.listOrders(tdb, branchId, open, ORDERS_PAGE);
  return { orders: rows.map((r) => toSummary(r.order, r.supplier, r.lineCount, r.amount)) };
}

export async function getOrder(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  now: number,
): Promise<PurchaseOrderDto> {
  return toOrder(tdb, await orderRow(tdb, ctx, id, 'inventory.view', now));
}

const orderAudit = (
  tdb: TenantDb,
  actor: AuditActor,
  action:
    | 'purchase_order.created'
    | 'purchase_order.updated'
    | 'purchase_order.sent'
    | 'purchase_order.received'
    | 'purchase_order.cancelled'
    | 'purchase_order.closed',
  id: string,
  data: Record<string, unknown>,
  now: number,
) =>
  auditEntry(
    tdb.db,
    actor,
    { tenantId: tdb.tenantId, action, entityType: 'purchase_order', entityId: id, data },
    now,
  );

/** The supplier and every ingredient must be this restaurant's and in use. */
async function checkOrder(tdb: TenantDb, input: PurchaseOrderInput) {
  const ids = input.lines.map((l) => l.ingredientId);
  const [supplier, found] = await Promise.all([
    repo.findSupplier(tdb, input.supplierId),
    inventoryRepo.findIngredientsByIds(tdb, ids),
  ]);
  const active = new Set(found.filter((i) => i.status === 'active').map((i) => i.id));
  const problems = [
    ...(supplier?.status === 'active'
      ? []
      : [{ path: 'supplierId', message: 'Choose a supplier that is in use' }]),
    ...ids.flatMap((id, index) =>
      active.has(id)
        ? []
        : [
            {
              path: `lines.${index}.ingredientId`,
              message: 'Choose an ingredient that is in use',
            },
          ],
    ),
  ];
  if (problems.length > 0) throw errors.validation(problems);
  return [
    batchAssertion(tdb.db, 'supplier_active', repo.supplierActive(tdb, input.supplierId)),
    batchAssertion(
      tdb.db,
      'order_ingredients_active',
      inventoryRepo.allIngredientsActive(tdb, ids),
    ),
  ];
}

const changedMeanwhile = () =>
  errors.conflict('This changed meanwhile: reload the purchase order and try again');

export async function createOrder(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  input: PurchaseOrderInput,
  now: number,
  actor: AuditActor,
): Promise<PurchaseOrderDto> {
  await stockBranch(tdb, ctx, branchId, 'inventory.manage', now);
  const by = userId(actor);
  const guards = await checkOrder(tdb, input);
  const id = newId();
  try {
    await runBatch(tdb.db, [
      ...guards,
      repo.insertOrder(tdb, {
        id,
        branchId,
        supplierId: input.supplierId,
        note: input.note,
        userId: by,
        now,
      }),
      repo.insertLines(tdb, id, input.lines),
      orderAudit(tdb, actor, 'purchase_order.created', id, { lines: input.lines.length }, now),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) throw changedMeanwhile();
    throw error;
  }
  return getOrder(tdb, ctx, id, now);
}

/** Only a draft: once sent, the supplier has it as it was. */
export async function updateOrder(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  input: PurchaseOrderInput,
  now: number,
  actor: AuditActor,
): Promise<PurchaseOrderDto> {
  const { order } = await orderRow(tdb, ctx, id, 'inventory.manage', now);
  if (order.status !== 'draft') throw errors.conflict('Only a draft can be changed');
  const guards = await checkOrder(tdb, input);
  try {
    await runBatch(tdb.db, [
      batchAssertion(tdb.db, 'purchase_order_draft', repo.orderIs(tdb, id, ['draft'])),
      ...guards,
      repo.updateOrder(tdb, id, { supplierId: input.supplierId, note: input.note }, now),
      repo.deleteLines(tdb, id),
      repo.insertLines(tdb, id, input.lines),
      orderAudit(
        tdb,
        actor,
        'purchase_order.updated',
        id,
        { number: order.number, lines: input.lines.length },
        now,
      ),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) throw changedMeanwhile();
    throw error;
  }
  return getOrder(tdb, ctx, id, now);
}

async function move(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  from: PurchaseOrderStatus,
  to: 'sent' | 'cancelled' | 'closed',
  number: number,
  now: number,
  actor: AuditActor,
) {
  try {
    await runBatch(tdb.db, [
      batchAssertion(tdb.db, 'purchase_order_unchanged', repo.orderIs(tdb, id, [from])),
      repo.updateOrder(tdb, id, { status: to, ...(to === 'sent' ? { sentAt: now } : {}) }, now),
      orderAudit(tdb, actor, `purchase_order.${to}`, id, { number }, now),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) throw changedMeanwhile();
    throw error;
  }
  return getOrder(tdb, ctx, id, now);
}

/** Records that the restaurant sent the order to its supplier. */
export async function sendOrder(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  now: number,
  actor: AuditActor,
): Promise<PurchaseOrderDto> {
  const { order } = await orderRow(tdb, ctx, id, 'inventory.manage', now);
  if (order.status !== 'draft') throw errors.conflict('This order was already sent or cancelled');
  return move(tdb, ctx, id, 'draft', 'sent', order.number, now, actor);
}

/** Cancels an order nothing arrived for, or closes one short: the rest is not coming. */
export async function cancelOrder(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  now: number,
  actor: AuditActor,
): Promise<PurchaseOrderDto> {
  const { order } = await orderRow(tdb, ctx, id, 'inventory.manage', now);
  const { status, number } = order;
  if (status === 'part_received') return move(tdb, ctx, id, status, 'closed', number, now, actor);
  if (status !== 'draft' && status !== 'sent') {
    throw errors.conflict('This order is already finished');
  }
  return move(tdb, ctx, id, status, 'cancelled', number, now, actor);
}

/**
 * A delivery: stock goes up at the price paid, costs are averaged, the order's lines are
 * ticked off, all in one batch. Never more than is still to come, so two people receiving
 * the same delivery cannot both add it; the same request twice is recorded once.
 */
export async function receiveOrder(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  input: PurchaseReceiptInput,
  now: number,
  actor: AuditActor,
): Promise<PurchaseOrderDto> {
  const { order, supplier } = await orderRow(tdb, ctx, id, 'inventory.manage', now);
  const by = userId(actor);
  const repeated = async () => {
    const earlier = await repo.findReceipt(tdb, input.requestId);
    if (!earlier) return null;
    if (earlier.purchaseOrderId !== id) {
      throw errors.conflict('This delivery was already recorded for another order');
    }
    return getOrder(tdb, ctx, id, now);
  };
  const before = await repeated();
  if (before) return before;
  if (order.status !== 'sent' && order.status !== 'part_received') {
    throw errors.conflict(
      order.status === 'draft' ? 'Mark the order as sent first' : 'This order is finished',
    );
  }
  const lines = new Map((await repo.linesOf(tdb, id)).map((l) => [l.ingredient.id, l]));
  const problems = input.lines.flatMap((l, index) => {
    const ordered = lines.get(l.ingredientId);
    if (!ordered) {
      return [{ path: `lines.${index}.ingredientId`, message: 'This is not on the order' }];
    }
    const left = ordered.line.quantity - ordered.line.receivedQuantity;
    if (l.quantity <= left) return [];
    const { name, unit } = ordered.ingredient;
    const message = `${name}: only ${formatQuantity(left, unit)} is still to come`;
    return [{ path: `lines.${index}.quantity`, message }];
  });
  if (problems.length > 0) throw errors.validation(problems);

  const receiptId = newId();
  try {
    await runBatch(tdb.db, [
      repo.insertReceipt(tdb, {
        id: receiptId,
        purchaseOrderId: id,
        requestId: input.requestId,
        note: input.note ?? null,
        receivedByUserId: by,
        receivedAt: now,
      }),
      batchAssertion(
        tdb.db,
        'purchase_order_open',
        repo.orderIs(tdb, id, ['sent', 'part_received']),
      ),
      batchAssertion(
        tdb.db,
        'purchase_lines_outstanding',
        repo.linesOutstanding(tdb, id, input.lines),
      ),
      ...inventoryRepo.receiveStock(tdb, {
        id: receiptId,
        branchId: order.branchId,
        lines: input.lines,
        reason: `PO #${order.number} · ${supplier.name}`,
        userId: by,
        now,
      }),
      ...repo.applyReceipt(tdb, id, input.lines, now),
      orderAudit(
        tdb,
        actor,
        'purchase_order.received',
        id,
        {
          number: order.number,
          supplier: supplier.name,
          amountMinor: input.lines.reduce(
            (sum, l) => sum + stockValueMinor(l.quantity, l.costPer1000Minor),
            0,
          ),
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isUniqueViolation(error, 'purchase_receipts.request_id')) {
      const other = await repeated();
      if (other) return other;
    }
    if (isBatchAssertionFailure(error)) throw changedMeanwhile();
    throw error;
  }
  return getOrder(tdb, ctx, id, now);
}
