import {
  IDEMPOTENCY_KEY_PATTERN,
  IDEMPOTENCY_KEY_TTL_MS,
  platformName,
  platformTotals,
  type CancelOrderInput,
  type CaptureMode,
  type CaptureOrderInput,
  type FoodType,
  type OrderDto,
  type PlatformOrderBody,
  type PlatformPaymentStatus,
  type PlatformSource,
} from '@dinegrid/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import { menuItems, menuItemVariants } from '../../db/schema';
import type { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { sha256Hex } from '../../lib/crypto';
import { AppError, errors } from '../../lib/errors';
import { newId } from '../../lib/id';
import { can } from '../../middleware/permissions';
import { auditEntry, type AuditActor } from '../audit/service';
import * as inventoryRepo from '../inventory/repo';
import { stockForOrder } from '../inventory/service';
import * as kitchenRepo from '../kitchen/repo';
import * as realtime from '../realtime/repo';
import * as subscriptions from '../subscriptions/service';
import { activeBranch } from '../tables/service';
import * as integrationsRepo from '../integrations/repo';
import * as repo from './repo';
import { getOrder } from './service';

/**
 * Orders from food ordering platforms (D-215): typed in by staff from the platform's own
 * tablet or app, or sent by a connected integration (D-216). They keep the platform's order
 * id, dish names, prices, charges and total as reported; the server only checks that the
 * amounts add up to that total and refuses the order rather than change it. A platform
 * order id is recorded once per restaurant and platform, so typing it in twice, or a
 * platform sending it twice, gives the first order back and nothing goes to the kitchen
 * again. They are never billed or paid through DineGrid.
 */

/** A dish the line names on the menu, checked to be this restaurant's. */
type MenuMatch = { itemId: string; variantId: string; foodType: FoodType; variantName: string };

export async function matchLines(
  tdb: TenantDb,
  lines: PlatformOrderBody['lines'],
): Promise<(MenuMatch | null)[]> {
  const variantIds = [...new Set(lines.flatMap((l) => (l.variantId ? [l.variantId] : [])))];
  const rows =
    variantIds.length === 0
      ? []
      : await tdb.db
          .select({
            variantId: menuItemVariants.id,
            itemId: menuItemVariants.itemId,
            variantName: menuItemVariants.name,
            foodType: menuItems.foodType,
          })
          .from(menuItemVariants)
          .innerJoin(
            menuItems,
            and(
              eq(menuItems.id, menuItemVariants.itemId),
              eq(menuItems.tenantId, menuItemVariants.tenantId),
            ),
          )
          .where(tdb.scope(menuItemVariants.tenantId, inArray(menuItemVariants.id, variantIds)))
          .all();
  const byVariant = new Map(rows.map((r) => [r.variantId, r]));
  return lines.map((line, index) => {
    if (!line.itemId && !line.variantId) {
      if (!line.foodType) {
        throw errors.validation(
          [{ path: `lines.${index}.foodType`, message: 'Say whether the dish is veg' }],
          'Some dishes need more detail',
        );
      }
      return null;
    }
    const row = line.variantId ? byVariant.get(line.variantId) : undefined;
    if (!row || row.itemId !== line.itemId) {
      throw errors.validation(
        [{ path: `lines.${index}.itemId`, message: 'Choose a dish from your menu' }],
        'Some dishes are not on your menu',
      );
    }
    return {
      itemId: row.itemId,
      variantId: row.variantId,
      foodType: row.foodType,
      variantName: row.variantName,
    };
  });
}

export type RecordInput = {
  branchId: string;
  source: PlatformSource;
  platformName: string;
  capture: CaptureMode;
  body: PlatformOrderBody;
  staffNote: string | null;
  /** Manual capture: who typed it in (it is confirmed by them). */
  takenByUserId: string | null;
  /** Integration: the connection that sent it (D-216). */
  integrationId: string | null;
};

export type Recorded = { orderId: string; number: number | null; duplicate: boolean };

/**
 * Stores a platform order with its lines, sends it to the kitchen when staff typed it in,
 * and tells the outlet's screens, in one batch. The same platform order id gives back the
 * order already recorded (`duplicate`). `extra` statements join the batch (the integration
 * marks its delivery handled in the same write).
 */
export async function recordPlatformOrder(
  tdb: TenantDb,
  input: RecordInput,
  now: number,
  actor: AuditActor,
  extra: (orderId: string) => Parameters<typeof runBatch>[1] = () => [],
): Promise<Recorded> {
  const { body } = input;
  const existing = await repo.findExternal(
    tdb,
    input.source,
    input.platformName,
    body.externalOrderId,
  );
  if (existing) return { orderId: existing.id, number: existing.number, duplicate: true };

  const totals = platformTotals(body);
  if (totals.totalMinor !== body.totalMinor) {
    throw errors.validation(
      [
        {
          path: 'totalMinor',
          message: `The dishes, tax and charges less the discount come to ${totals.totalMinor} paise, not ${body.totalMinor}`,
        },
      ],
      'The amounts do not add up to the total',
    );
  }
  const matches = await matchLines(tdb, body.lines);
  const orderId = newId();
  const lineRows: repo.LineRow[] = [];
  const addonRows: repo.AddonRow[] = [];
  body.lines.forEach((line, index) => {
    const match = matches[index] ?? null;
    const lineId = newId();
    const subtotal = line.unitPriceMinor * line.quantity;
    lineRows.push({
      id: lineId,
      orderId,
      lineNumber: index + 1,
      menuItemId: match?.itemId ?? null,
      variantId: match?.variantId ?? null,
      platformItemRef: line.platformItemRef ?? null,
      // The platform's own name is kept, matched or not.
      itemName: line.name,
      variantName: line.variantName ?? match?.variantName ?? 'Regular',
      foodType: match?.foodType ?? line.foodType ?? null,
      quantity: line.quantity,
      unitPriceMinor: line.unitPriceMinor,
      // The platform reports tax for the whole order.
      taxRateBps: 0,
      subtotalMinor: subtotal,
      taxMinor: 0,
      totalMinor: subtotal,
      note: line.note ?? null,
    });
    line.modifiers.forEach((m, sortOrder) =>
      addonRows.push({
        id: newId(),
        orderItemId: lineId,
        optionId: null,
        groupName: 'Add-ons',
        optionName: m.name,
        priceMinor: m.priceMinor,
        foodType: null,
        sortOrder,
      }),
    );
  });

  const manual = input.takenByUserId !== null;
  const useStock = manual
    ? await stockForOrder(tdb, { id: orderId, branchId: input.branchId }, now)
    : [];
  try {
    await runBatch(tdb.db, [
      repo.insertPlatformOrder(tdb, {
        id: orderId,
        branchId: input.branchId,
        source: input.source,
        fulfilment: body.fulfilment,
        capture: input.capture,
        platformName: input.platformName,
        externalOrderId: body.externalOrderId,
        integrationId: input.integrationId,
        takenByUserId: input.takenByUserId,
        customerName: body.customerName ?? null,
        customerPhone: body.customerPhone ?? null,
        paymentStatus: body.paymentStatus,
        paymentMethod: body.paymentMethod ?? null,
        discountMinor: body.discountMinor,
        deliveryChargeMinor: body.deliveryChargeMinor,
        packagingChargeMinor: body.packagingChargeMinor,
        staffNote: input.staffNote,
        note: body.note ?? null,
        subtotalMinor: totals.subtotalMinor,
        taxMinor: body.taxMinor,
        totalMinor: body.totalMinor,
        placedAt: now,
      }),
      repo.insertLines(tdb, lineRows),
      ...(addonRows.length > 0 ? [repo.insertAddons(tdb, addonRows)] : []),
      // Typed in by staff: already accepted on the platform, so straight to the kitchen.
      ...(manual ? [kitchenRepo.queueOrder(tdb, orderId, now)] : []),
      ...useStock,
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'order.captured',
          entityType: 'order',
          entityId: orderId,
          data: {
            source: input.source,
            platform: input.platformName,
            externalOrderId: body.externalOrderId,
            capture: input.capture,
            totalMinor: body.totalMinor,
          },
        },
        now,
      ),
      realtime.outboxEvent(
        tdb,
        {
          branchId: input.branchId,
          type: manual ? 'order.confirmed' : 'order.placed',
          entity: { type: 'order', id: orderId },
          data: {
            number: realtime.orderNumberSql(tdb, orderId),
            tableCode: null,
            platform: input.platformName,
          },
        },
        now,
      ),
      ...extra(orderId),
    ]);
  } catch (error) {
    if (isUniqueViolation(error, 'orders.external_order_id')) {
      const other = await repo.findExternal(
        tdb,
        input.source,
        input.platformName,
        body.externalOrderId,
      );
      if (other) return { orderId: other.id, number: other.number, duplicate: true };
    }
    throw error;
  }
  const stored = await repo.findOrder(tdb, orderId);
  return { orderId, number: stored?.order.number ?? null, duplicate: false };
}

/**
 * Staff type in an order taken on a platform (`order.external.capture`). An order id
 * already recorded is refused with the order it is (409), so the kitchen never gets it
 * twice; a retried request with the same `Idempotency-Key` returns the order it made.
 */
export async function captureOrder(
  tdb: TenantDb,
  ctx: TenantContext,
  idempotencyKey: string | undefined,
  input: CaptureOrderInput,
  now: number,
  actor: AuditActor,
): Promise<{ order: OrderDto; replayed: boolean }> {
  if (idempotencyKey === undefined || !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
    throw errors.badRequest('Send an Idempotency-Key header (16–64 letters, digits, - or _)');
  }
  const userId = actor.userId;
  if (!userId) throw errors.forbidden();
  const branch = await activeBranch(tdb, ctx, input.branchId, 'order.external.capture');
  if (branch.status !== 'active') throw errors.conflict('Restore the outlet first');
  if (input.source === 'other' && !input.platformName) {
    throw errors.validation(
      [{ path: 'platformName', message: 'Enter the platform’s name' }],
      'Enter the platform’s name',
    );
  }
  const scope = `staff:${userId}`;
  const requestHash = await sha256Hex(JSON.stringify(input));
  const kept = await repo.findKey(tdb, scope, idempotencyKey);
  if (kept && kept.expiresAt > now) {
    if (kept.requestHash !== requestHash) {
      throw errors.conflict('This Idempotency-Key was already used for a different order');
    }
    return { order: await getOrder(tdb, ctx, kept.resultId), replayed: true };
  }

  const ent = await subscriptions.entitlements(tdb, now);
  if (!ent.usable || !ent.plan) {
    throw new AppError(
      'SUBSCRIPTION_INACTIVE',
      'The subscription is not active, so orders cannot be recorded',
    );
  }
  const name = platformName(input.source, input.platformName);
  const { branchId, source, staffNote, ...rest } = input;
  const body: PlatformOrderBody = { ...rest };
  delete (body as { platformName?: string }).platformName;
  const recorded = await recordPlatformOrder(
    tdb,
    {
      branchId,
      source,
      platformName: name,
      capture: 'manual',
      body,
      staffNote: staffNote ?? null,
      takenByUserId: userId,
      integrationId: null,
    },
    now,
    actor,
    (orderId) => [
      repo.dropExpiredKey(tdb, scope, idempotencyKey, now),
      repo.insertKey(tdb, {
        scope,
        key: idempotencyKey,
        requestHash,
        resultId: orderId,
        createdAt: now,
        expiresAt: now + IDEMPOTENCY_KEY_TTL_MS,
      }),
    ],
  );
  if (recorded.duplicate) {
    throw errors.conflict(
      `${name} order ${body.externalOrderId} is already recorded as #${recorded.number ?? '?'}`,
      { orderId: recorded.orderId, number: recorded.number, duplicate: true },
    );
  }
  return { order: await getOrder(tdb, ctx, recorded.orderId), replayed: false };
}

async function platformOrder(tdb: TenantDb, ctx: TenantContext, id: string) {
  const order = await getOrder(tdb, ctx, id);
  if (!order.platform)
    throw errors.conflict('Only orders from food ordering platforms can be changed here');
  if (
    !can(ctx, 'order.external.capture', { branchId: order.branchId }) &&
    !can(ctx, 'order.confirm', { branchId: order.branchId })
  ) {
    throw errors.forbidden();
  }
  return order;
}

/**
 * A platform order is called off: the platform or the customer cancelled it (staff record
 * what the platform shows), or an integration said so. Its dishes leave the kitchen screen.
 */
export async function cancelPlatformOrder(
  tdb: TenantDb,
  ctx: TenantContext | null,
  id: string,
  input: CancelOrderInput,
  now: number,
  actor: AuditActor,
  options: { notifyPlatform: boolean } = { notifyPlatform: true },
): Promise<void> {
  if (ctx) await platformOrder(tdb, ctx, id);
  const row = await repo.findOrder(tdb, id);
  const branchId = row?.order.branchId;
  const number = row?.order.number;
  if (!branchId) throw errors.notFound('Order');
  const integrationId = row.order.integrationId;
  try {
    await runBatch(tdb.db, [
      batchAssertion(tdb.db, 'order_cancellable', repo.isCancellableSql(tdb, id)),
      repo.cancel(tdb, id, input.reason, now),
      // What it took from stock goes back (Task 5.3); nothing if it was never confirmed.
      ...inventoryRepo.returnStock(tdb, { id, branchId }, actor.userId, now),
      // Cancelled here, not on the platform: tell the partner (D-216).
      ...(integrationId && options.notifyPlatform
        ? [integrationsRepo.queueCallback(tdb, integrationId, id, 'cancelled', input.reason, now)]
        : []),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'order.cancelled',
          entityType: 'order',
          entityId: id,
          data: { number: number ?? null, reason: input.reason },
        },
        now,
      ),
      realtime.outboxEvent(
        tdb,
        {
          branchId,
          type: 'order.cancelled',
          entity: { type: 'order', id },
          data: { number: number ?? null, tableCode: null },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) {
      throw errors.conflict('This order was already cancelled or turned down');
    }
    throw error;
  }
}

export async function setPlatformPayment(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  paymentStatus: PlatformPaymentStatus,
  now: number,
  actor: AuditActor,
): Promise<OrderDto> {
  const order = await platformOrder(tdb, ctx, id);
  if (order.platform?.paymentStatus === paymentStatus) return order;
  await runBatch(tdb.db, [
    repo.setPaymentStatus(tdb, id, paymentStatus),
    auditEntry(
      tdb.db,
      actor,
      {
        tenantId: tdb.tenantId,
        action: 'order.payment_updated',
        entityType: 'order',
        entityId: id,
        data: {
          number: order.number,
          from: order.platform?.paymentStatus ?? null,
          to: paymentStatus,
        },
      },
      now,
    ),
    realtime.outboxEvent(
      tdb,
      {
        branchId: order.branchId,
        type: 'order.updated',
        entity: { type: 'order', id },
        data: { number: order.number, tableCode: null },
      },
      now,
    ),
  ]);
  return getOrder(tdb, ctx, id);
}
