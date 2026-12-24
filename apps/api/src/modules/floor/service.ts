import {
  countStages,
  FLOOR_TABLE_STATUSES,
  floorTableStatus,
  orderProgress,
  orderStage,
  TABLE_CLOSED_HOLD_MS,
  type FloorTableDto,
  type FloorTableStatus,
  type FloorViewDto,
  type KitchenItemStatus,
  type OrderStage,
} from '@dinegrid/shared';
import type { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import * as assignmentsRepo from '../assignments/repo';
import * as diningRepo from '../dining/repo';
import { activeBranch } from '../tables/service';
import * as tablesRepo from '../tables/repo';
import * as repo from './repo';

/**
 * The floor view (Task 3.5): every active table of an outlet with its status, worked out
 * now from its sitting, orders, kitchen items and requests (`floorTableStatus`), never
 * stored. Anyone who can see the outlet reads it.
 */
export async function floorView(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  now: number,
): Promise<FloorViewDto> {
  await activeBranch(tdb, ctx, branchId, 'branch.view');
  const [floors, tables, sittings, guests, closed, orders, items, requests, assignments] =
    await Promise.all([
      tablesRepo.listFloors(tdb, branchId, 'active'),
      tablesRepo.listTables(tdb, branchId, 'active'),
      repo.openSittings(tdb, branchId),
      diningRepo.activeGuestsInBranch(tdb, branchId),
      repo.recentlyClosed(tdb, branchId, now - TABLE_CLOSED_HOLD_MS),
      repo.openOrders(tdb, branchId),
      repo.openOrderItems(tdb, branchId),
      repo.openRequests(tdb, branchId),
      assignmentsRepo.listActiveInBranch(tdb, branchId),
    ]);

  const itemsOf = group(
    items,
    (i) => i.orderId,
    (i): KitchenItemStatus => i.status,
  );
  const stagesOf = group(
    orders,
    (o) => o.diningSessionId,
    (o): OrderStage | null =>
      orderStage({ status: o.status, progress: orderProgress(itemsOf.get(o.id) ?? []) }),
  );
  const kindsOf = group(
    requests,
    (r) => r.diningSessionId,
    (r) => r.kind,
  );
  const guestsOf = group(
    guests,
    (g) => g.guest.diningSessionId,
    (g) => g.guest.id,
  );
  const sittingOf = new Map(sittings.map((s) => [s.tableId, s]));
  const closedOf = new Map(closed.map((c) => [c.tableId, c.closedAt]));
  const waiterOf = new Map(
    assignments.map((a) => [
      a.a.tableId,
      { membershipId: a.a.waiterMembershipId, displayName: a.waiterName },
    ]),
  );

  const counts = Object.fromEntries(FLOOR_TABLE_STATUSES.map((s) => [s, 0])) as Record<
    FloorTableStatus,
    number
  >;
  let nextChangeAt: number | null = null;
  const dtoOf = (t: (typeof tables)[number]['table']): FloorTableDto => {
    const sitting = sittingOf.get(t.id);
    const kinds = sitting ? (kindsOf.get(sitting.id) ?? []) : [];
    const stages = countStages(sitting ? (stagesOf.get(sitting.id) ?? []) : []);
    const lastClosedAt = closedOf.get(t.id) ?? null;
    const status = floorTableStatus(
      {
        sitting: sitting ? { orders: stages, billRequested: kinds.includes('bill') } : null,
        lastClosedAt,
      },
      now,
    );
    counts[status]++;
    const freeAt =
      status === 'closed' && lastClosedAt !== null ? lastClosedAt + TABLE_CLOSED_HOLD_MS : null;
    if (freeAt !== null && (nextChangeAt === null || freeAt < nextChangeAt)) nextChangeAt = freeAt;
    return {
      table: {
        id: t.id,
        code: t.code,
        seats: t.seats,
        position: t.posX !== null && t.posY !== null ? { x: t.posX, y: t.posY } : null,
      },
      status,
      sitting: sitting
        ? {
            id: sitting.id,
            openedAt: sitting.openedAt,
            guests: guestsOf.get(sitting.id)?.length ?? 0,
          }
        : null,
      waiter: waiterOf.get(t.id) ?? null,
      waiterCalled: kinds.includes('call_waiter'),
      orders: stages,
      closedAt: status === 'closed' ? lastClosedAt : null,
      freeAt,
    };
  };

  const byFloor = group(
    tables,
    (r) => r.table.floorId,
    (r) => dtoOf(r.table),
  );
  return {
    floors: floors
      .map((f) => ({
        id: f.id,
        name: f.name,
        arrangedAt: f.arrangedAt,
        tables: byFloor.get(f.id) ?? [],
      }))
      .filter((f) => f.tables.length > 0),
    counts,
    at: now,
    nextChangeAt,
  };
}

function group<T, V>(list: readonly T[], key: (t: T) => string, value: (t: T) => V) {
  const map = new Map<string, V[]>();
  for (const item of list) {
    const k = key(item);
    const values = map.get(k) ?? [];
    values.push(value(item));
    map.set(k, values);
  }
  return map;
}
