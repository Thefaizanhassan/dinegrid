import {
  dayStartIst,
  IDEMPOTENCY_KEY_PATTERN,
  IDEMPOTENCY_KEY_TTL_MS,
  orderProgress,
  priceOrder,
  type CounterDto,
  type GuestOrderDto,
  type GuestOrdersDto,
  type OrderDto,
  type OrderLineDto,
  type OrderStatus,
  type PlaceOrderInput,
  type RejectOrderInput,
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
import * as rateLimit from '../../lib/rate-limit';
import { HOUR_MS } from '../../lib/time';
import { can } from '../../middleware/permissions';
import { auditEntry, type AuditActor } from '../audit/service';
import * as diningRepo from '../dining/repo';
import { requireActive } from '../dining/service';
import { buildOutletMenu } from '../menu/service';
import * as subscriptions from '../subscriptions/service';
import { activeBranch } from '../tables/service';
import * as branchRepo from '../branches/repo';
import { settingsOf } from '../branches/settings';
import * as kitchenRepo from '../kitchen/repo';
import * as realtime from '../realtime/repo';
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
    const lines = linesOf.get(o.id) ?? [];
    return {
      id: o.id,
      number: o.number,
      status: o.status,
      branchId: o.branchId,
      diningSessionId: o.diningSessionId,
      table: { id: o.tableId, code: tableCode },
      guest: { guestNumber: o.guestNumber, displayName: o.guestName },
      lines,
      note: o.note,
      subtotalMinor: o.subtotalMinor,
      taxMinor: o.taxMinor,
      totalMinor: o.totalMinor,
      taxInclusive: o.taxInclusive,
      placedAt: o.placedAt,
      decidedAt: o.decidedAt,
      confirmedAutomatically: o.autoConfirmed,
      decidedBy:
        o.decidedByUserId && decidedByName !== null
          ? { userId: o.decidedByUserId, displayName: decidedByName }
          : null,
      rejectReason: o.rejectReason,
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
  return {
    id: order.id,
    number: order.number,
    status: order.status,
    branchId: order.branchId,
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
  };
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
  input: PlaceOrderInput,
): Promise<{ order: GuestOrderDto; replayed: boolean }> {
  const { db, now } = deps;
  if (idempotencyKey === undefined || !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
    throw errors.badRequest('Send an Idempotency-Key header (16–64 letters, digits, - or _)');
  }
  const row = await requireActive(db, token, now);
  const tdb = new TenantDb(db, row.guest.tenantId);
  const scope = `guest:${row.guest.id}`;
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
  const itemIds = [...new Set(input.lines.map((l) => l.itemId))];
  const versions = await repo.menuVersions(tdb, itemIds);
  const menu = await buildOutletMenu(tdb, row.dining.branchId);
  const priced = priceOrder(menu, input.lines, { taxInclusive: menu.pricesIncludeTax });
  if (!priced.ok) {
    throw errors.validation(
      priced.issues.map((i) => ({ path: `lines.${i.line}.${i.field}`, message: i.message })),
      'Some dishes cannot be ordered as chosen',
    );
  }
  const pricing = priced.pricing;
  if (pricing.totalMinor !== input.expectedTotalMinor) {
    throw errors.conflict('Prices have changed. Check your order and send it again.', {
      totalMinor: pricing.totalMinor,
    });
  }

  const orderId = newId();
  // Read inside the batch: the outlet's setting when the order is stored decides.
  const autoConfirm = branchRepo.autoConfirmSql(tdb, row.dining.branchId);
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
      // Confirmed automatically (Task 3.2): straight to the kitchen; otherwise selects nothing.
      kitchenRepo.queueOrder(tdb, orderId, now),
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

// ---------------------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------------------

export async function listBranchOrders(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  status: OrderStatus | 'all',
): Promise<OrderDto[]> {
  await activeBranch(tdb, ctx, branchId, 'branch.view');
  const rows = await repo.branchOrders(
    tdb,
    branchId,
    status === 'all' ? null : status,
    ORDER_LIST_LIMIT,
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

const alreadyDecided = (status: OrderStatus) =>
  errors.conflict(
    status === 'confirmed'
      ? 'This order was already confirmed'
      : status === 'rejected'
        ? 'This order was already turned down'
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
