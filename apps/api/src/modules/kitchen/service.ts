import {
  kitchenStep,
  kitchenStepPermission,
  KITCHEN_VIEW_LIMIT,
  STATIONS_PER_BRANCH_MAX,
  type CreateStationInput,
  type KitchenChangeInput,
  type KitchenItemDto,
  type KitchenTicketDto,
  type KitchenViewDto,
  type SetStationRoutesInput,
  type StationDto,
  type StationsDto,
  type UpdateStationInput,
} from '@dinegrid/shared';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import type { KitchenStation } from '../../db/schema';
import type { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import { can } from '../../middleware/permissions';
import { auditEntry, type AuditActor } from '../audit/service';
import * as realtime from '../realtime/repo';
import * as staffRepo from '../staff/repo';
import { requireUsable } from '../subscriptions/service';
import { activeBranch } from '../tables/service';
import * as repo from './repo';

/**
 * Kitchen stations, routing of dishes to them, and the kitchen display (Task 3.3).
 *
 * Who may do what: anyone who can see the outlet sees its stations and kitchen; the owner,
 * restaurant manager and the outlet's branch managers (`branch.settings.manage`) set up
 * stations and routes; kitchen staff (`kitchen.update`) move items through the kitchen;
 * front-of-house staff (`order.serve`) mark them served.
 */

type StationRow = Awaited<ReturnType<typeof repo.listStations>>[number];

function toStationDto({ station: s, routedItems, openItems }: StationRow): StationDto {
  return {
    id: s.id,
    branchId: s.branchId,
    name: s.name,
    isDefault: s.isDefault,
    status: s.status,
    routedItems,
    openItems,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

async function manageableBranch(tdb: TenantDb, ctx: TenantContext, branchId: string, now: number) {
  const branch = await activeBranch(tdb, ctx, branchId, 'branch.settings.manage');
  if (branch.status !== 'active') throw errors.conflict('Restore the outlet first');
  await requireUsable(tdb, now);
  return branch;
}

/** A station in the caller's outlets (404 outside them, D-055). */
async function stationInScope(tdb: TenantDb, ctx: TenantContext, id: string) {
  const station = isUuid(id) ? await repo.findStation(tdb, id) : undefined;
  if (!station || !can(ctx, 'branch.view', { branchId: station.branchId })) {
    throw errors.notFound('Station');
  }
  return station;
}

async function stationDto(tdb: TenantDb, station: KitchenStation): Promise<StationDto> {
  const rows = await repo.listStations(tdb, station.branchId, true);
  const row = rows.find((r) => r.station.id === station.id);
  if (!row) throw errors.notFound('Station');
  return toStationDto(row);
}

function actorId(actor: AuditActor): string {
  if (!actor.userId) throw errors.forbidden();
  return actor.userId;
}

const nameTaken = () =>
  errors.validation([{ path: 'name', message: 'Another station of this outlet has this name' }]);

// ---------------------------------------------------------------- stations and routes

export async function stationsOf(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
): Promise<StationsDto> {
  await activeBranch(tdb, ctx, branchId, 'branch.view');
  const [stations, routes] = await Promise.all([
    repo.listStations(tdb, branchId),
    repo.listRoutes(tdb, branchId),
  ]);
  return { stations: stations.map(toStationDto), routes };
}

/**
 * Adds a station. The outlet's first station (none is the default yet) becomes the default
 * unless the request says otherwise, so dishes always have somewhere to go.
 */
export async function createStation(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  input: CreateStationInput,
  now: number,
  actor: AuditActor,
): Promise<StationDto> {
  await manageableBranch(tdb, ctx, branchId, now);
  actorId(actor);
  if ((await repo.countActive(tdb, branchId)) >= STATIONS_PER_BRANCH_MAX) {
    throw errors.conflict(`An outlet can have at most ${STATIONS_PER_BRANCH_MAX} stations`);
  }
  const isDefault = input.isDefault ?? !(await repo.hasDefault(tdb, branchId));
  const id = newId();
  try {
    await runBatch(tdb.db, [
      ...(isDefault ? [repo.clearDefault(tdb, branchId, id, now)] : []),
      repo.insertStation(tdb, { id, branchId, name: input.name, isDefault, now }),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'station.created',
          entityType: 'station',
          entityId: id,
          data: { branchId, name: input.name, isDefault },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isUniqueViolation(error, 'kitchen_stations.name')) throw nameTaken();
    throw error;
  }
  const station = await repo.findStation(tdb, id);
  if (!station) throw errors.notFound('Station');
  return stationDto(tdb, station);
}

/** Renames a station or makes it the outlet's default (taking the mark off the other). */
export async function updateStation(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  input: UpdateStationInput,
  now: number,
  actor: AuditActor,
): Promise<StationDto> {
  const station = await stationInScope(tdb, ctx, id);
  await manageableBranch(tdb, ctx, station.branchId, now);
  actorId(actor);
  if (station.status !== 'active') throw errors.conflict('This station is archived');
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  if (input.name !== undefined && input.name !== station.name) {
    changes.name = { from: station.name, to: input.name };
  }
  if (input.isDefault !== undefined && input.isDefault !== station.isDefault) {
    changes.isDefault = { from: station.isDefault, to: input.isDefault };
  }
  if (Object.keys(changes).length === 0) return stationDto(tdb, station);
  try {
    await runBatch(tdb.db, [
      ...(input.isDefault === true ? [repo.clearDefault(tdb, station.branchId, id, now)] : []),
      repo.updateStation(
        tdb,
        id,
        {
          ...(changes.name && input.name !== undefined ? { name: input.name } : {}),
          ...(changes.isDefault && input.isDefault !== undefined
            ? { isDefault: input.isDefault }
            : {}),
        },
        now,
      ),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'station.updated',
          entityType: 'station',
          entityId: id,
          data: { branchId: station.branchId, changes },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isUniqueViolation(error, 'kitchen_stations.name')) throw nameTaken();
    throw error;
  }
  return stationDto(tdb, { ...station, id });
}

/**
 * Archives a station once nothing is waiting at it (409 otherwise: finish those items
 * first). Its routes go, so its dishes fall back to the default station.
 */
export async function archiveStation(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  now: number,
  actor: AuditActor,
): Promise<StationDto> {
  const station = await stationInScope(tdb, ctx, id);
  await manageableBranch(tdb, ctx, station.branchId, now);
  actorId(actor);
  if (station.status !== 'active') throw errors.conflict('This station is already archived');
  try {
    await runBatch(tdb.db, [
      batchAssertion(tdb.db, 'station_idle', repo.stationIdleSql(tdb, id)),
      repo.removeRoutesTo(tdb, id),
      repo.archiveStation(tdb, id, now),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'station.archived',
          entityType: 'station',
          entityId: id,
          data: { branchId: station.branchId, name: station.name },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) {
      throw errors.conflict('Items are still being prepared at this station. Finish them first');
    }
    throw error;
  }
  return stationDto(tdb, station);
}

/**
 * Routes dishes to stations in one outlet; `stationId: null` removes a dish's route, so it
 * goes to the default station. Applies to orders confirmed from now on.
 */
export async function setRoutes(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  input: SetStationRoutesInput,
  now: number,
  actor: AuditActor,
): Promise<StationsDto> {
  await manageableBranch(tdb, ctx, branchId, now);
  actorId(actor);
  const itemIds = input.routes.map((r) => r.itemId);
  const [known, stations] = await Promise.all([
    repo.existingItems(tdb, itemIds),
    repo.listStations(tdb, branchId),
  ]);
  const knownIds = new Set(known.map((i) => i.id));
  const stationIds = new Set(stations.map((s) => s.station.id));
  const issues = input.routes.flatMap((r, i) => [
    ...(knownIds.has(r.itemId) ? [] : [{ path: `routes.${i}.itemId`, message: 'Unknown dish' }]),
    ...(r.stationId === null || stationIds.has(r.stationId)
      ? []
      : [{ path: `routes.${i}.stationId`, message: 'Choose a station of this outlet' }]),
  ]);
  if (issues.length > 0) throw errors.validation(issues);

  await runBatch(tdb.db, [
    ...input.routes.map((r) =>
      r.stationId === null
        ? repo.removeRoute(tdb, branchId, r.itemId)
        : repo.setRoute(tdb, { branchId, itemId: r.itemId, stationId: r.stationId }, now),
    ),
    auditEntry(
      tdb.db,
      actor,
      {
        tenantId: tdb.tenantId,
        action: 'station.routes_updated',
        entityType: 'branch',
        entityId: branchId,
        data: {
          dishes: input.routes.length,
          routed: input.routes.filter((r) => r.stationId !== null).length,
        },
      },
      now,
    ),
  ]);
  return stationsOf(tdb, ctx, branchId);
}

// ---------------------------------------------------------------- the kitchen display

export function parseStationFilter(value: string | undefined): repo.KitchenFilter | null {
  if (value === undefined || value === '' || value === 'all') return { kind: 'all' };
  if (value === 'none') return { kind: 'none' };
  return isUuid(value) ? { kind: 'station', id: value } : null;
}

/** An outlet's kitchen: tickets (orders) with items not yet served, oldest first. */
export async function kitchenView(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  station: string | undefined,
): Promise<KitchenViewDto> {
  await activeBranch(tdb, ctx, branchId, 'branch.view');
  const filter = parseStationFilter(station);
  if (!filter) {
    throw errors.validation([{ path: 'station', message: 'Choose a station, all or none' }]);
  }
  const stations = await repo.listStations(tdb, branchId, true);
  if (filter.kind === 'station' && !stations.some((s) => s.station.id === filter.id)) {
    throw errors.notFound('Station');
  }
  const rows = await repo.openItems(tdb, branchId, filter, KITCHEN_VIEW_LIMIT + 1);
  const truncated = rows.length > KITCHEN_VIEW_LIMIT;
  const shown = rows.slice(0, KITCHEN_VIEW_LIMIT);
  const addons = await repo.addonNames(
    tdb,
    shown.map((r) => r.item.orderItemId),
  );
  const addonsOf = new Map<string, string[]>();
  for (const a of addons) addonsOf.set(a.lineId, [...(addonsOf.get(a.lineId) ?? []), a.name]);

  const tickets = new Map<string, KitchenTicketDto>();
  for (const { item, line, order, tableCode } of shown) {
    const dto: KitchenItemDto = {
      id: item.orderItemId,
      orderId: item.orderId,
      stationId: item.stationId,
      status: item.status,
      itemName: line.itemName,
      variantName: line.variantName,
      foodType: line.foodType,
      quantity: line.quantity,
      addons: addonsOf.get(item.orderItemId) ?? [],
      note: line.note,
      queuedAt: item.queuedAt,
      startedAt: item.startedAt,
      readyAt: item.readyAt,
      version: item.version,
    };
    const ticket = tickets.get(item.orderId);
    if (ticket) ticket.items.push(dto);
    else {
      tickets.set(item.orderId, {
        orderId: item.orderId,
        number: order.number,
        tableCode,
        guestName: order.guestName,
        note: order.note,
        source: order.source,
        fulfilment: order.fulfilment,
        platform:
          order.externalOrderId === null
            ? null
            : {
                name: order.platformName ?? '',
                externalOrderId: order.externalOrderId,
                customerName: order.customerName,
              },
        queuedAt: order.decidedAt ?? item.queuedAt,
        items: [dto],
      });
    }
  }
  // Only stations still active are offered for the screen; archived ones may still hold items.
  const visible = stations.filter((s) => s.station.status === 'active' || s.openItems > 0);
  return { stations: visible.map(toStationDto), tickets: [...tickets.values()], truncated };
}

/**
 * Moves kitchen items one step (forward, or back after a mistaken tap), all or none: every
 * item must still be at `from` when the batch runs, so two people tapping at once make one
 * change and the other gets 409. Items must be in one outlet the caller works in.
 */
export async function changeItems(
  tdb: TenantDb,
  ctx: TenantContext,
  input: KitchenChangeInput,
  now: number,
  actor: AuditActor,
): Promise<{ changed: number }> {
  const direction = kitchenStep(input.from, input.to);
  if (!direction)
    throw errors.validation([{ path: 'to', message: 'Items move one step at a time' }]);
  const rows = await repo.findItems(tdb, input.itemIds);
  const branchIds = new Set(rows.map((r) => r.item.branchId));
  if (
    rows.length !== input.itemIds.length ||
    [...branchIds].some((branchId) => !can(ctx, 'branch.view', { branchId }))
  ) {
    throw errors.notFound('Kitchen item');
  }
  if (branchIds.size !== 1) {
    throw errors.validation([{ path: 'itemIds', message: 'Choose items of one outlet' }]);
  }
  const branchId = [...branchIds][0] as string;
  if (!can(ctx, kitchenStepPermission(input.from, input.to), { branchId })) {
    throw errors.forbidden();
  }
  const userId = actorId(actor);
  if (rows.some((r) => r.item.status !== input.from)) throw itemsMoved();

  const byOrder = new Map<string, (typeof rows)[number][]>();
  for (const r of rows) byOrder.set(r.item.orderId, [...(byOrder.get(r.item.orderId) ?? []), r]);
  try {
    await runBatch(tdb.db, [
      batchAssertion(tdb.db, 'kitchen_items_at', repo.allAtSql(tdb, input.itemIds, input.from)),
      repo.moveItems(tdb, input.itemIds, input.from, input.to, direction, userId, now),
      ...[...byOrder.entries()].map(([orderId, items]) => {
        const first = items[0];
        return realtime.outboxEvent(
          tdb,
          {
            branchId,
            diningSessionId: first?.diningSessionId ?? null,
            type: 'order.kitchen_updated',
            entity: { type: 'order', id: orderId },
            data: {
              number: first?.number ?? null,
              tableCode: first?.tableCode ?? null,
              to: input.to,
              items: items.length,
            },
          },
          now,
        );
      }),
      // D-210: dishes ready to take out; floor staff of the table are told (once per tap).
      ...(input.to === 'ready'
        ? [...byOrder.entries()].map(([orderId, items]) =>
            staffRepo.notify(
              tdb,
              {
                branchId,
                kind: 'order.ready',
                dedupeKey: `ready:${orderId}:${[...items.map((i) => i.item.orderItemId)].sort()[0] ?? ''}`,
                entity: { type: 'order', id: orderId },
                data: {
                  tableCode: items[0]?.tableCode ?? null,
                  orderNumber: items[0]?.number ?? null,
                },
                target: { table: staffRepo.orderTableSql(tdb, orderId) },
                exceptUserId: userId,
              },
              now,
            ),
          )
        : []),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) throw itemsMoved();
    throw error;
  }
  return { changed: input.itemIds.length };
}

const itemsMoved = () =>
  errors.conflict(
    'Someone has already moved some of these items. The screen shows them as they are now',
  );
