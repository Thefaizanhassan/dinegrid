import {
  dayStartIst,
  IDEMPOTENCY_KEY_PATTERN,
  IDEMPOTENCY_KEY_TTL_MS,
  maskPhone,
  orderProgress,
  priceOrder,
  type CounterDto,
  type GuestOrderDto,
  type GuestOrdersDto,
  type OrderDto,
  type OrderLineDto,
  type OrderListQuery,
  type OrderPricing,
  type OrderStatus,
  type PlaceOrderInput,
  type RejectOrderInput,
  type TableCustomerDto,
  type TakeOrderInput,
} from '@dinegrid/shared';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch, type Database } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import type { OrderItemAddon } from '../../db/schema';
import { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { sha256Hex } from '../../lib/crypto';
import { AppError, errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import { requireInOrderArea } from '../branches/settings';
import * as rateLimit from '../../lib/rate-limit';
import { HOUR_MS } from '../../lib/time';
import { can } from '../../middleware/permissions';
import { auditEntry, type AuditActor } from '../audit/service';
import * as crmRepo from '../crm/repo';
import * as diningRepo from '../dining/repo';
import { requireActive } from '../dining/service';
import { buildOutletMenu } from '../menu/service';
import * as subscriptions from '../subscriptions/service';
import * as tablesRepo from '../tables/repo';
import { activeBranch, getTable } from '../tables/service';
import { activeTableSql } from '../assignments/repo';
import * as branchRepo from '../branches/repo';
import { settingsOf } from '../branches/settings';
import { stockForOrder } from '../inventory/service';
import * as kitchenRepo from '../kitchen/repo';
import * as realtime from '../realtime/repo';
import * as staffRepo from '../staff/repo';
import * as integrationsRepo from '../integrations/repo';
import * as repo from './repo';

/** Orders per guest and per IP address. A table orders a few times an hour at most. */
export const ORDER_GUEST_RULE = { limit: 30, windowMs: HOUR_MS };
export const ORDER_IP_RULE = { limit: 600, windowMs: HOUR_MS };

/** Orders shown in one staff list. */
export const ORDER_LIST_LIMIT = 100;

// ---------------------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------------------

type OrderLines = Awaited<ReturnType<typeof repo.linesOf>>;

function toLineDto(line: repo.LineWithKitchen, addons: OrderItemAddon[]): OrderLineDto {
  return {
    id: line.id,
    itemId: line.menuItemId,
    itemName: line.itemName,
    variantName: line.variantName,
    foodType: line.foodType,
    quantity: line.quantity,
    addons: addons.map((a) => ({
      groupName: a.groupName,
      name: a.optionName,
      priceMinor: a.priceMinor,
      foodType: a.foodType,
    })),
    unitPriceMinor: line.unitPriceMinor,
    taxRateBps: line.taxRateBps,
    subtotalMinor: line.subtotalMinor,
    taxMinor: line.taxMinor,
    totalMinor: line.totalMinor,
    note: line.note,
    kitchenStatus: line.kitchenStatus,
  };
}

function toOrderDtos(rows: repo.OrderRow[], { lines, addons }: OrderLines): OrderDto[] {
  const addonsOf = new Map<string, OrderItemAddon[]>();
  for (const a of addons) addonsOf.set(a.orderItemId, [...(addonsOf.get(a.orderItemId) ?? []), a]);
  const linesOf = new Map<string, OrderLineDto[]>();
  for (const l of lines) {
    linesOf.set(l.orderId, [
      ...(linesOf.get(l.orderId) ?? []),
      toLineDto(l, addonsOf.get(l.id) ?? []),
    ]);
  }
  return rows.map(({ order: o, tableCode, decidedByName }) => {
    const decidedBy =
      o.decidedByUserId && decidedByName !== null
        ? { userId: o.decidedByUserId, displayName: decidedByName }
        : null;
    const lines = linesOf.get(o.id) ?? [];
    return {
      id: o.id,
      number: o.number,
      status: o.status,
      branchId: o.branchId,
      source: o.source,
      fulfilment: o.fulfilment,
      platform:
        o.externalOrderId === null
          ? null
          : {
              name: o.platformName ?? '',
              externalOrderId: o.externalOrderId,
              capture: o.capture ?? 'manual',
              customerName: o.customerName,
              customerPhone: o.customerPhone,
              paymentStatus: o.paymentStatus ?? 'unknown',
              paymentMethod: o.paymentMethod,
              discountMinor: o.discountMinor,
              deliveryChargeMinor: o.deliveryChargeMinor,
              packagingChargeMinor: o.packagingChargeMinor,
              staffNote: o.staffNote,
            },
      diningSessionId: o.diningSessionId,
      table: o.tableId === null || tableCode === null ? null : { id: o.tableId, code: tableCode },
      guest:
        o.guestNumber === null ? null : { guestNumber: o.guestNumber, displayName: o.guestName },
      // Staff who take an order confirm it as they send it, so the decider is the taker.
      takenBy: o.takenByUserId ? decidedBy : null,
      lines,
      note: o.note,
      subtotalMinor: o.subtotalMinor,
      taxMinor: o.taxMinor,
      totalMinor: o.totalMinor,
      taxInclusive: o.taxInclusive,
      placedAt: o.placedAt,
      decidedAt: o.decidedAt,
      confirmedAutomatically: o.autoConfirmed,
      decidedBy,
      rejectReason: o.rejectReason,
      cancelledAt: o.cancelledAt,
      cancelReason: o.cancelReason,
      progress: orderProgress(lines.map((l) => l.kitchenStatus)),
      version: o.version,
    };
  });
}

async function loadOrders(tdb: TenantDb, rows: repo.OrderRow[]): Promise<OrderDto[]> {
  return toOrderDtos(
    rows,
    await repo.linesOf(
      tdb,
      rows.map((r) => r.order.id),
    ),
  );
}

/** The guest's view: no staff names; their own orders marked. */
function forGuest(order: OrderDto, isYours: boolean): GuestOrderDto {
  // Guests only ever see their table's orders, which always have a table and a sitting.
  if (!order.table || !order.diningSessionId) throw errors.notFound('Order');
  return {
    id: order.id,
    number: order.number,
    status: order.status,
    branchId: order.branchId,
    source: order.source,
    fulfilment: order.fulfilment,
    diningSessionId: order.diningSessionId,
    table: order.table,
    guest: order.guest,
    lines: order.lines,
    note: order.note,
    subtotalMinor: order.subtotalMinor,
    taxMinor: order.taxMinor,
    totalMinor: order.totalMinor,
    taxInclusive: order.taxInclusive,
    placedAt: order.placedAt,
    decidedAt: order.decidedAt,
    confirmedAutomatically: order.confirmedAutomatically,
    rejectReason: order.rejectReason,
    progress: order.progress,
    version: order.version,
    isYours,
    takenByStaff: order.takenBy !== null,
  };
}

/** The order's lines and add-ons as stored, from its pricing. */
function rowsFor(orderId: string, pricing: OrderPricing) {
  const lineRows: repo.LineRow[] = [];
  const addonRows: repo.AddonRow[] = [];
  pricing.lines.forEach((line, index) => {
    const lineId = newId();
    lineRows.push({
      id: lineId,
      orderId,
      lineNumber: index + 1,
      menuItemId: line.itemId,
      variantId: line.variantId,
      itemName: line.itemName,
      variantName: line.variantName,
      foodType: line.foodType,
      quantity: line.quantity,
      unitPriceMinor: line.unitPriceMinor,
      taxRateBps: line.taxRateBps,
      subtotalMinor: line.subtotalMinor,
      taxMinor: line.taxMinor,
      totalMinor: line.totalMinor,
      note: line.note,
    });
    line.addons.forEach((a, sortOrder) =>
      addonRows.push({
        id: newId(),
        orderItemId: lineId,
        optionId: a.optionId,
        groupName: a.groupName,
        optionName: a.name,
        priceMinor: a.priceMinor,
        foodType: a.foodType,
        sortOrder,
      }),
    );
  });
  return { lineRows, addonRows };
}

/**
 * Prices `input` against the outlet's menu now, with the versions read first (a change
 * after that read fails the batch guard). Refuses dishes that cannot be ordered as chosen,
 * and a total that differs from the one the screen showed.
 */
async function priceAgainstMenu(
  tdb: TenantDb,
  branchId: string,
  input: PlaceOrderInput,
  changedMessage: string,
) {
  const itemIds = [...new Set(input.lines.map((l) => l.itemId))];
  const versions = await repo.menuVersions(tdb, itemIds);
  const menu = await buildOutletMenu(tdb, branchId);
  const priced = priceOrder(menu, input.lines, { taxInclusive: menu.pricesIncludeTax });
  if (!priced.ok) {
    throw errors.validation(
      priced.issues.map((i) => ({ path: `lines.${i.line}.${i.field}`, message: i.message })),
      'Some dishes cannot be ordered as chosen',
    );
  }
  if (priced.pricing.totalMinor !== input.expectedTotalMinor) {
    throw errors.conflict(changedMessage, { totalMinor: priced.pricing.totalMinor });
  }
  return { versions, pricing: priced.pricing };
}

// ---------------------------------------------------------------------------------------
// Guests
// ---------------------------------------------------------------------------------------

export type PlaceDeps = { db: Database; d1: D1Database; now: number; ip: string };

/** Guest-facing wording for a restaurant that cannot take phone orders now. */
const notTakingOrders = (code: 'SUBSCRIPTION_INACTIVE' | 'PLAN_LIMIT_REACHED') =>
  new AppError(
    code,
    'This restaurant is not taking orders from phones right now. Please order with a member of staff.',
  );

/**
 * A guest places an order. The server prices it from the outlet's current menu (the
 * browser sends no prices) and refuses it when the total differs from the one the guest
 * saw. `idempotencyKey` makes retries safe: the same key and order return the order
 * already placed; the same key with a different order is refused.
 *
 * Written in one batch: the sitting is still open, the guest still there, the menu
 * unchanged since it was priced, and the month's order limit not reached (checked inside
 * the batch); then the key, the order, its lines and add-ons, and table activity.
 */
export async function placeOrder(
  deps: PlaceDeps,
  token: string | undefined,
  idempotencyKey: string | undefined,
  { location, ...input }: PlaceOrderInput,
): Promise<{ order: GuestOrderDto; replayed: boolean }> {
  const { db, now } = deps;
  if (idempotencyKey === undefined || !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
    throw errors.badRequest('Send an Idempotency-Key header (16–64 letters, digits, - or _)');
  }
  const row = await requireActive(db, token, now);
  const tdb = new TenantDb(db, row.guest.tenantId);
  const scope = `guest:${row.guest.id}`;
  // Without the position: it differs a little each time the same order is sent again.
  const requestHash = await sha256Hex(JSON.stringify(input));

  const replay = async () => {
    const kept = await repo.findKey(tdb, scope, idempotencyKey);
    if (!kept || kept.expiresAt <= now) return null;
    if (kept.requestHash !== requestHash) {
      throw errors.conflict('This Idempotency-Key was already used for a different order');
    }
    return { order: await guestOrder(tdb, kept.resultId, row.guest.id), replayed: true };
  };
  const earlier = await replay();
  if (earlier) return earlier;

  await rateLimit.enforce(deps.d1, `order:ip:${deps.ip}`, ORDER_IP_RULE, now);
  await rateLimit.enforce(deps.d1, `order:guest:${row.guest.id}`, ORDER_GUEST_RULE, now);
  await requireInOrderArea(tdb, row.dining.branchId, location);

  const ent = await subscriptions.entitlements(tdb, now);
  const plan = ent.plan;
  if (!ent.usable || !plan) throw notTakingOrders('SUBSCRIPTION_INACTIVE');
  const capacity = await subscriptions.orderCapacity(tdb, plan, now).catch((error) => {
    if (error instanceof AppError && error.code === 'PLAN_LIMIT_REACHED') {
      throw notTakingOrders('PLAN_LIMIT_REACHED');
    }
    throw error;
  });

  // Versions first, then the menu: a change after this read fails the batch guard.
  const { versions, pricing } = await priceAgainstMenu(
    tdb,
    row.dining.branchId,
    input,
    'Prices have changed. Check your order and send it again.',
  );

  const orderId = newId();
  // Read inside the batch: the outlet's setting when the order is stored decides.
  const autoConfirm = branchRepo.autoConfirmSql(tdb, row.dining.branchId);
  const { lineRows, addonRows } = rowsFor(orderId, pricing);
  const useStock = await stockForOrder(tdb, { id: orderId, branchId: row.dining.branchId }, now);

  try {
    await runBatch(db, [
      batchAssertion(db, 'dining_session_open', diningRepo.isOpenSql(tdb, row.dining.id)),
      batchAssertion(db, 'guest_active', repo.guestActiveSql(tdb, row.guest.id)),
      batchAssertion(
        db,
        'menu_unchanged',
        repo.menuUnchangedSql(tdb, row.dining.branchId, versions),
      ),
      ...(capacity.guard ? [capacity.guard] : []),
      repo.dropExpiredKey(tdb, scope, idempotencyKey, now),
      repo.insertKey(tdb, {
        scope,
        key: idempotencyKey,
        requestHash,
        resultId: orderId,
        createdAt: now,
        expiresAt: now + IDEMPOTENCY_KEY_TTL_MS,
      }),
      repo.insertOrder(
        tdb,
        {
          id: orderId,
          branchId: row.dining.branchId,
          tableId: row.dining.tableId,
          diningSessionId: row.dining.id,
          guestSessionId: row.guest.id,
          guestNumber: row.guest.guestNumber,
          guestName: row.guest.displayName,
          note: input.note ?? null,
          subtotalMinor: pricing.subtotalMinor,
          taxMinor: pricing.taxMinor,
          totalMinor: pricing.totalMinor,
          taxInclusive: pricing.taxInclusive,
          placedAt: now,
        },
        autoConfirm,
      ),
      repo.insertLines(tdb, lineRows),
      ...(addonRows.length > 0 ? [repo.insertAddons(tdb, addonRows)] : []),
      // Confirmed automatically (Task 3.2): straight to the kitchen and out of stock (Task
      // 5.3); otherwise both select nothing.
      kitchenRepo.queueOrder(tdb, orderId, now),
      ...useStock,
      diningRepo.touchSession(tdb, row.dining.id, now),
      realtime.outboxEvent(
        tdb,
        {
          branchId: row.dining.branchId,
          diningSessionId: row.dining.id,
          type: 'order.placed',
          entity: { type: 'order', id: orderId },
          data: {
            number: realtime.orderNumberSql(tdb, orderId),
            tableCode: row.tableCode,
            autoConfirmed: autoConfirm,
          },
        },
        now,
      ),
      // D-210: a waiter for the table if it has none, and staff told of the order.
      ...staffRepo.autoAssign(
        tdb,
        { branchId: row.dining.branchId, tableId: row.dining.tableId },
        now,
      ).statements,
      staffRepo.notify(
        tdb,
        {
          branchId: row.dining.branchId,
          kind: 'order.new',
          dedupeKey: `order:${orderId}`,
          entity: { type: 'order', id: orderId },
          data: { tableCode: row.tableCode, orderNumber: realtime.orderNumberSql(tdb, orderId) },
          target: { table: row.dining.tableId },
        },
        now,
      ),
    ]);
  } catch (error) {
    // The same key sent twice at once: the other request placed the order.
    if (isUniqueViolation(error, 'idempotency_keys.key')) {
      const other = await replay();
      if (other) return other;
    }
    if (isBatchAssertionFailure(error)) throw await whyRefused(tdb, row, plan, now);
    throw error;
  }
  return { order: await guestOrder(tdb, orderId, row.guest.id), replayed: false };
}

/** After a failed guard: say which condition no longer held. */
async function whyRefused(
  tdb: TenantDb,
  row: Awaited<ReturnType<typeof requireActive>>,
  plan: NonNullable<subscriptions.Entitlements['plan']>,
  now: number,
): Promise<AppError> {
  const [session, guest] = await Promise.all([
    diningRepo.findSession(tdb, row.dining.id),
    diningRepo.findGuest(tdb, row.guest.id),
  ]);
  if (session?.s.status !== 'open' || guest?.endedAt !== null) {
    return errors.conflict('This table is not open right now');
  }
  try {
    await subscriptions.orderCapacity(tdb, plan, now);
  } catch (error) {
    if (error instanceof AppError && error.code === 'PLAN_LIMIT_REACHED') {
      return notTakingOrders('PLAN_LIMIT_REACHED');
    }
    throw error;
  }
  return errors.conflict('The menu just changed. Check your order and send it again.');
}

async function guestOrder(tdb: TenantDb, orderId: string, guestId: string) {
  const row = await repo.findOrder(tdb, orderId);
  if (!row) throw errors.notFound('Order');
  const [order] = await loadOrders(tdb, [row]);
  if (!order) throw errors.notFound('Order');
  return forGuest(order, row.order.guestSessionId === guestId);
}

/** Every order at the guest's table in this sitting, theirs marked. */
export async function guestOrders(
  db: Database,
  token: string | undefined,
  now: number,
): Promise<GuestOrdersDto> {
  const row = await requireActive(db, token, now);
  const tdb = new TenantDb(db, row.guest.tenantId);
  const rows = await repo.sessionOrders(tdb, row.dining.id);
  const placedBy = new Map(rows.map((r) => [r.order.id, r.order.guestSessionId]));
  const orders = await loadOrders(tdb, rows);
  return { orders: orders.map((o) => forGuest(o, placedBy.get(o.id) === row.guest.id)) };
}

/**
 * One order from the verified customer's history (D-214), with its lines and where it
 * stands. Only orders placed from a place at a table linked to this customer's number are
 * found; any other id reads as not found, so ids cannot be probed.
 */
export async function customerOrder(
  db: Database,
  token: string | undefined,
  orderId: string,
  now: number,
): Promise<GuestOrderDto> {
  const row = await requireActive(db, token, now);
  const customerId = row.guest.customerId;
  if (customerId === null) throw errors.forbidden('Verify your phone number to see your account');
  if (!isUuid(orderId)) throw errors.notFound('Order');
  const tdb = new TenantDb(db, row.guest.tenantId);
  const found = await repo.findOrder(tdb, orderId);
  const placedBy = found?.order.guestSessionId
    ? await diningRepo.findGuest(tdb, found.order.guestSessionId)
    : null;
  if (!found || placedBy?.customerId !== customerId) throw errors.notFound('Order');
  const [order] = await loadOrders(tdb, [found]);
  if (!order) throw errors.notFound('Order');
  return forGuest(order, true);
}

// ---------------------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------------------

export async function listBranchOrders(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  status: OrderStatus | 'all',
  filter: Omit<OrderListQuery, 'status'> = {},
): Promise<OrderDto[]> {
  await activeBranch(tdb, ctx, branchId, 'branch.view');
  const rows = await repo.branchOrders(
    tdb,
    branchId,
    status === 'all' ? null : status,
    ORDER_LIST_LIMIT,
    filter,
  );
  return loadOrders(tdb, rows);
}

/**
 * The counter screen of one outlet (Task 3.2): orders waiting for staff, oldest first,
 * whether the outlet asks staff to confirm, today's numbers (India time) and open tables.
 */
export async function counterView(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  now: number,
): Promise<CounterDto> {
  await activeBranch(tdb, ctx, branchId, 'branch.view');
  const [settings, waitingRows, today, open] = await Promise.all([
    settingsOf(tdb, branchId),
    repo.branchOrders(tdb, branchId, 'placed', ORDER_LIST_LIMIT),
    repo.countsSince(tdb, branchId, dayStartIst(now)),
    diningRepo.listOpenInBranch(tdb, branchId),
  ]);
  return {
    orderConfirmation: settings.orderConfirmation,
    waiting: await loadOrders(tdb, waitingRows),
    today,
    openTables: open.length,
  };
}

/** An order in the caller's outlets (404 outside them, D-055). */
async function getRow(tdb: TenantDb, ctx: TenantContext, id: string) {
  const row = isUuid(id) ? await repo.findOrder(tdb, id) : undefined;
  if (!row || !can(ctx, 'branch.view', { branchId: row.order.branchId })) {
    throw errors.notFound('Order');
  }
  return row;
}

export async function getOrder(tdb: TenantDb, ctx: TenantContext, id: string): Promise<OrderDto> {
  const [order] = await loadOrders(tdb, [await getRow(tdb, ctx, id)]);
  if (!order) throw errors.notFound('Order');
  return order;
}

/**
 * One order of a restaurant for the Super Admin's activity log (support work). The caller
 * has checked the platform role; the read stays inside `tdb`'s restaurant.
 */
export async function orderForPlatform(tdb: TenantDb, id: string): Promise<OrderDto> {
  const row = isUuid(id) ? await repo.findOrder(tdb, id) : undefined;
  const [order] = row ? await loadOrders(tdb, [row]) : [];
  if (!order) throw errors.notFound('Order');
  return order;
}

const alreadyDecided = (status: OrderStatus) =>
  errors.conflict(
    status === 'confirmed'
      ? 'This order was already confirmed'
      : status === 'rejected'
        ? 'This order was already turned down'
        : status === 'cancelled'
          ? 'This order was cancelled'
          : 'This order was already dealt with',
  );

/**
 * Staff confirm or turn down a new order. Conditional on the order still waiting, so two
 * people deciding at once give one decision (and one audit entry) and a 409 for the other.
 */
export async function decideOrder(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  decision: { status: 'confirmed' } | ({ status: 'rejected' } & RejectOrderInput),
  now: number,
  actor: AuditActor,
): Promise<OrderDto> {
  const row = await getRow(tdb, ctx, id);
  if (!can(ctx, 'order.confirm', { branchId: row.order.branchId })) throw errors.forbidden();
  if (row.order.status !== 'placed') throw alreadyDecided(row.order.status);
  const userId = actor.userId;
  if (!userId) throw errors.forbidden();
  const useStock =
    decision.status === 'confirmed'
      ? await stockForOrder(tdb, { id, branchId: row.order.branchId }, now)
      : [];
  try {
    await runBatch(tdb.db, [
      batchAssertion(tdb.db, 'order_placed', repo.isPlacedSql(tdb, id)),
      repo.decide(
        tdb,
        id,
        decision.status === 'confirmed'
          ? { status: 'confirmed', userId, now }
          : { status: 'rejected', userId, now, reason: decision.reason },
      ),
      // A confirmed order goes to the kitchen in the same batch (Task 3.3).
      ...(decision.status === 'confirmed' ? [kitchenRepo.queueOrder(tdb, id, now)] : []),
      // …and its ingredients leave the stock (Task 5.3).
      ...useStock,
      // An order from an integration: tell the partner it was accepted or turned down.
      ...(row.order.integrationId
        ? [
            integrationsRepo.queueCallback(
              tdb,
              row.order.integrationId,
              id,
              decision.status === 'confirmed' ? 'accepted' : 'rejected',
              decision.status === 'rejected' ? decision.reason : null,
              now,
            ),
          ]
        : []),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: decision.status === 'confirmed' ? 'order.confirmed' : 'order.rejected',
          entityType: 'order',
          entityId: id,
          data: {
            number: row.order.number,
            tableCode: row.tableCode,
            platform: row.order.platformName,
            totalMinor: row.order.totalMinor,
            ...(decision.status === 'rejected' ? { reason: decision.reason } : {}),
          },
        },
        now,
      ),
      realtime.outboxEvent(
        tdb,
        {
          branchId: row.order.branchId,
          diningSessionId: row.order.diningSessionId,
          type: decision.status === 'confirmed' ? 'order.confirmed' : 'order.rejected',
          entity: { type: 'order', id },
          data: { number: row.order.number, tableCode: row.tableCode },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) {
      const current = await repo.findOrder(tdb, id);
      throw alreadyDecided(current?.order.status ?? 'placed');
    }
    throw error;
  }
  return getOrder(tdb, ctx, id);
}

/** The orders of some sittings (staff view), turned-down ones left out (waiter screen, Task 3.4). */
export async function sittingOrders(
  tdb: TenantDb,
  diningSessionIds: readonly string[],
): Promise<OrderDto[]> {
  const rows = (
    await Promise.all(diningSessionIds.map((id) => repo.sessionOrders(tdb, id)))
  ).flat();
  return loadOrders(
    tdb,
    rows.filter((r) => r.order.status !== 'rejected'),
  );
}

// ---------------------------------------------------------------------------------------
// Orders taken by staff (Task 4.1)
// ---------------------------------------------------------------------------------------

const archived = () => errors.conflict('This table or its outlet is archived');

/**
 * A member of staff takes an order at a table (`order.create`): for a guest without a
 * phone, or anyone who would rather order with staff. The table is opened if nobody has
 * opened it yet. Priced by the server from the outlet's menu like a guest's order; the
 * total the screen showed must match. Confirmed by the person who sends it, so it goes
 * straight to the kitchen. `idempotencyKey` makes a retry return the same order.
 *
 * One batch: the table and outlet still active, the sitting opened unless open and still
 * the one read, the menu unchanged, the plan's monthly order limit; then the key, the order
 * with its lines, the kitchen items, table activity, an audit entry and the live event.
 */
export async function takeOrder(
  tdb: TenantDb,
  ctx: TenantContext,
  tableId: string,
  idempotencyKey: string | undefined,
  input: TakeOrderInput,
  now: number,
  actor: AuditActor,
): Promise<{ order: OrderDto; replayed: boolean }> {
  if (idempotencyKey === undefined || !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
    throw errors.badRequest('Send an Idempotency-Key header (16–64 letters, digits, - or _)');
  }
  const userId = actor.userId;
  if (!userId) throw errors.forbidden();
  const { table } = await getTable(tdb, ctx, tableId, 'order.create');
  const scope = `staff:${userId}`;
  const requestHash = await sha256Hex(JSON.stringify({ tableId, ...input }));

  const replay = async () => {
    const kept = await repo.findKey(tdb, scope, idempotencyKey);
    if (!kept || kept.expiresAt <= now) return null;
    if (kept.requestHash !== requestHash) {
      throw errors.conflict('This Idempotency-Key was already used for a different order');
    }
    return { order: await getOrder(tdb, ctx, kept.resultId), replayed: true };
  };
  const earlier = await replay();
  if (earlier) return earlier;

  if (table.status !== 'active') throw archived();

  const ent = await subscriptions.entitlements(tdb, now);
  const plan = ent.plan;
  if (!ent.usable || !plan) {
    throw new AppError(
      'SUBSCRIPTION_INACTIVE',
      'The subscription is not active, so orders cannot be taken',
    );
  }
  const capacity = await subscriptions.orderCapacity(tdb, plan, now);

  // The name typed goes on the bill; without one, the name this number is known by.
  const given = input.customer ?? null;
  const known = given?.phone ? await crmRepo.findByPhone(tdb, given.phone) : undefined;
  const customer = given && { name: given.name ?? known?.name ?? null, phone: given.phone };

  const { versions, pricing } = await priceAgainstMenu(
    tdb,
    table.branchId,
    input,
    'Prices have changed. Check the order and send it again.',
  );

  // The table's sitting: the open one, or a new one opened in the batch.
  const open = await diningRepo.findOpenForTable(tdb, table.id);
  const sessionId = open?.id ?? newId();
  const orderId = newId();
  const { lineRows, addonRows } = rowsFor(orderId, pricing);
  const useStock = await stockForOrder(tdb, { id: orderId, branchId: table.branchId }, now);

  try {
    await runBatch(tdb.db, [
      batchAssertion(tdb.db, 'dining_table_active', activeTableSql(tdb, table.id)),
      ...(open
        ? []
        : [
            diningRepo.openUnlessOpen(tdb, {
              id: sessionId,
              branchId: table.branchId,
              tableId: table.id,
              now,
            }),
          ]),
      // Someone else opened (or closed) the table meanwhile: refuse rather than guess.
      batchAssertion(tdb.db, 'dining_session_open', diningRepo.isOpenSql(tdb, sessionId)),
      batchAssertion(
        tdb.db,
        'menu_unchanged',
        repo.menuUnchangedSql(tdb, table.branchId, versions),
      ),
      ...(capacity.guard ? [capacity.guard] : []),
      repo.dropExpiredKey(tdb, scope, idempotencyKey, now),
      repo.insertKey(tdb, {
        scope,
        key: idempotencyKey,
        requestHash,
        resultId: orderId,
        createdAt: now,
        expiresAt: now + IDEMPOTENCY_KEY_TTL_MS,
      }),
      repo.insertStaffOrder(tdb, {
        id: orderId,
        branchId: table.branchId,
        tableId: table.id,
        diningSessionId: sessionId,
        takenByUserId: userId,
        note: input.note ?? null,
        subtotalMinor: pricing.subtotalMinor,
        taxMinor: pricing.taxMinor,
        totalMinor: pricing.totalMinor,
        taxInclusive: pricing.taxInclusive,
        placedAt: now,
      }),
      repo.insertLines(tdb, lineRows),
      ...(addonRows.length > 0 ? [repo.insertAddons(tdb, addonRows)] : []),
      kitchenRepo.queueOrder(tdb, orderId, now),
      ...useStock,
      diningRepo.touchSession(tdb, sessionId, now),
      ...(customer ? [diningRepo.setCustomer(tdb, sessionId, customer)] : []),
      ...(customer?.phone
        ? [
            crmRepo.rememberCustomer(
              tdb,
              { id: newId(), phone: customer.phone, name: customer.name },
              now,
            ),
          ]
        : []),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'order.taken',
          entityType: 'order',
          entityId: orderId,
          data: { tableCode: table.code, totalMinor: pricing.totalMinor, openedTable: !open },
        },
        now,
      ),
      realtime.outboxEvent(
        tdb,
        {
          branchId: table.branchId,
          diningSessionId: sessionId,
          type: 'order.confirmed',
          entity: { type: 'order', id: orderId },
          data: { number: realtime.orderNumberSql(tdb, orderId), tableCode: table.code },
        },
        now,
      ),
      // D-210, D-225: a table without a waiter gets one, whatever the outlet's automatic
      // assignment setting: whoever took the order if they are an on-duty waiter, else the
      // least busy on-duty waiter, else the outlet's least busy waiter.
      ...staffRepo.autoAssign(
        tdb,
        { branchId: table.branchId, tableId: table.id, prefer: ctx.membership.id, always: true },
        now,
      ).statements,
    ]);
  } catch (error) {
    if (isUniqueViolation(error, 'idempotency_keys.key')) {
      const other = await replay();
      if (other) return other;
    }
    if (isBatchAssertionFailure(error)) {
      const still = await tablesRepo.findTable(tdb, table.id);
      if (!still || still.table.status !== 'active') throw archived();
      const current = await diningRepo.findOpenForTable(tdb, table.id);
      if (!current) throw archived();
      if (current.id !== sessionId) {
        throw errors.conflict('The table was opened or closed just now. Send the order again.');
      }
      await subscriptions.orderCapacity(tdb, plan, now);
      throw errors.conflict('The menu just changed. Check the order and send it again.');
    }
    throw error;
  }
  return { order: await getOrder(tdb, ctx, orderId), replayed: false };
}

/**
 * The name a mobile number is known by, for staff taking an order (D-247). Only the name:
 * visits, spending and notes stay with the customer pages and their permissions.
 */
export async function knownCustomer(
  tdb: TenantDb,
  ctx: TenantContext,
  phone: string,
): Promise<{ name: string | null } | null> {
  if (!can(ctx, 'order.create')) throw errors.forbidden();
  const found = await crmRepo.findByPhone(tdb, phone);
  return found ? { name: found.name } : null;
}

/** Who a table is ordering for now, or null. */
export async function tableCustomer(
  tdb: TenantDb,
  ctx: TenantContext,
  tableId: string,
): Promise<TableCustomerDto | null> {
  const { table } = await getTable(tdb, ctx, tableId, 'order.create');
  const open = await diningRepo.findOpenForTable(tdb, table.id);
  return open ? toTableCustomer(open.customerName, open.customerPhone) : null;
}

export function toTableCustomer(
  name: string | null,
  phone: string | null,
): TableCustomerDto | null {
  if (name === null && phone === null) return null;
  return { name, phoneMasked: phone === null ? null : maskPhone(phone) };
}
