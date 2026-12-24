import {
  QR_PATH_PREFIX,
  type CreateFloorInput,
  type CreateTableInput,
  type FloorLayoutInput,
  type FloorDto,
  type Permission,
  type TableDto,
  type UpdateFloorInput,
  type UpdateTableInput,
} from '@dinegrid/shared';
import { runBatch } from '../../db/client';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { isUniqueViolation } from '../../db/errors';
import type { DiningTable, Floor, QrCode } from '../../db/schema';
import type { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { randomToken } from '../../lib/crypto';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import { withoutUndefined } from '../../lib/object';
import { can } from '../../middleware/permissions';
import { releaseActive } from '../assignments/repo';
import { auditEntry, changes, type AuditActor } from '../audit/service';
import { billingGaps, closeOpen, nothingToBillSql } from '../dining/repo';
import * as realtime from '../realtime/repo';
import { getBranch } from '../branches/service';
import { requireUsable, tableCapacity, type Capacity } from '../subscriptions/service';
import * as repo from './repo';

const NAME_TAKEN = { path: 'name', message: 'Another floor of this outlet has this name' };
const CODE_TAKEN = { path: 'code', message: 'Another table of this outlet has this code' };

/** Where printed QR codes point: `GUEST_BASE_URL`, or the address the console runs on. */
export function qrUrl(base: string, token: string) {
  return `${base.replace(/\/+$/, '')}${QR_PATH_PREFIX}${token}`;
}

export function toFloorDto(f: Floor): FloorDto {
  return {
    id: f.id,
    branchId: f.branchId,
    name: f.name,
    sortOrder: f.sortOrder,
    status: f.status,
    archivedAt: f.archivedAt,
    createdAt: f.createdAt,
    updatedAt: f.updatedAt,
  };
}

export function toTableDto(t: DiningTable, qr: QrCode | null, base: string): TableDto {
  return {
    id: t.id,
    branchId: t.branchId,
    floorId: t.floorId,
    code: t.code,
    seats: t.seats,
    sortOrder: t.sortOrder,
    status: t.status,
    qr:
      qr && t.status === 'active'
        ? { id: qr.id, token: qr.token, url: qrUrl(base, qr.token), createdAt: qr.createdAt }
        : null,
    archivedAt: t.archivedAt,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

function conflicts(error: unknown, cap?: Capacity): never {
  cap?.rethrowLimit(error);
  // Only archiving asserts, and only that nothing is left to bill (D-226).
  if (isBatchAssertionFailure(error)) throw errors.billRequired([], []);
  if (isUniqueViolation(error, 'floors.name')) {
    throw errors.conflict('Floor name already in use', { fields: [NAME_TAKEN] });
  }
  if (isUniqueViolation(error, 'dining_tables.code')) {
    throw errors.conflict('Table code already in use', { fields: [CODE_TAKEN] });
  }
  throw error;
}

/**
 * Checks the caller may act on something in `branchId`. Outside their outlets it does not
 * exist for them (404, decision D-055); a missing permission is 403.
 */
function authorizeIn(ctx: TenantContext, permission: Permission, branchId: string, what: string) {
  if (!can(ctx, 'branch.view', { branchId })) throw errors.notFound(what);
  if (!can(ctx, permission, { branchId })) throw errors.forbidden();
}

/** An active outlet in the caller's scope (floors and tables are added only to those). */
export async function activeBranch(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  permission: Permission,
) {
  authorizeIn(ctx, permission, branchId, 'Branch');
  const branch = await getBranch(tdb, branchId);
  return branch;
}

function requireActiveBranch(branch: { status: string }) {
  if (branch.status !== 'active') throw errors.conflict('Restore the outlet first');
}

export async function getFloor(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  permission: Permission = 'branch.view',
) {
  const floor = isUuid(id) ? await repo.findFloor(tdb, id) : undefined;
  if (!floor) throw errors.notFound('Floor');
  authorizeIn(ctx, permission, floor.branchId, 'Floor');
  return floor;
}

export async function getTable(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  permission: Permission = 'branch.view',
) {
  const found = isUuid(id) ? await repo.findTable(tdb, id) : undefined;
  if (!found) throw errors.notFound('Table');
  authorizeIn(ctx, permission, found.table.branchId, 'Table');
  return found;
}

function audit(
  tdb: TenantDb,
  actor: AuditActor,
  action:
    | 'floor.created'
    | 'floor.updated'
    | 'floor.archived'
    | 'floor.restored'
    | 'floor.arranged'
    | 'table.created'
    | 'table.updated'
    | 'table.archived'
    | 'table.restored'
    | 'table.qr_regenerated',
  entityId: string,
  now: number,
  data: Record<string, unknown> = {},
) {
  return auditEntry(
    tdb.db,
    actor,
    {
      tenantId: tdb.tenantId,
      action,
      entityType: action.startsWith('floor') ? 'floor' : 'table',
      entityId,
      data,
    },
    now,
  );
}

// ---------------------------------------------------------------- floors

export async function createFloor(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  input: CreateFloorInput,
  now: number,
  actor: AuditActor,
) {
  const branch = await activeBranch(tdb, ctx, branchId, 'table.manage');
  requireActiveBranch(branch);
  await requireUsable(tdb, now);
  const row = {
    id: newId(),
    branchId,
    name: input.name,
    sortOrder: input.sortOrder ?? (await repo.nextFloorSort(tdb, branchId)),
    status: 'active' as const,
    archivedAt: null,
    arrangedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  await runBatch(tdb.db, [
    repo.insertFloor(tdb, row),
    audit(tdb, actor, 'floor.created', row.id, now, { branchId, name: row.name }),
  ]).catch((e: unknown) => conflicts(e));
  return { ...row, tenantId: tdb.tenantId } satisfies Floor;
}

export async function updateFloor(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  input: UpdateFloorInput,
  now: number,
  actor: AuditActor,
) {
  const current = await getFloor(tdb, ctx, id, 'table.manage');
  if (current.status === 'archived') throw errors.conflict('Restore the floor before editing it');
  await requireUsable(tdb, now);
  const patch = { ...withoutUndefined(input), updatedAt: now };
  const diff = changes(current, patch);
  if (Object.keys(diff).length === 0) return current;
  await runBatch(tdb.db, [
    repo.updateFloor(tdb, id, patch),
    audit(tdb, actor, 'floor.updated', id, now, { changes: diff }),
  ]).catch((e: unknown) => conflicts(e));
  return getFloor(tdb, ctx, id);
}

/** Archive (only when no active table is on it) or restore. Idempotent. */
export async function setFloorArchived(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  archived: boolean,
  now: number,
  actor: AuditActor,
) {
  const current = await getFloor(tdb, ctx, id, 'table.manage');
  if ((current.status === 'archived') === archived) return current;
  if (archived && (await repo.activeTableCount(tdb, id)) > 0) {
    throw errors.conflict('Archive or move the tables on this floor first');
  }
  if (!archived) requireActiveBranch(await getBranch(tdb, current.branchId));
  await runBatch(tdb.db, [
    repo.updateFloor(tdb, id, {
      status: archived ? 'archived' : 'active',
      archivedAt: archived ? now : null,
      updatedAt: now,
    }),
    audit(tdb, actor, archived ? 'floor.archived' : 'floor.restored', id, now),
  ]);
  return getFloor(tdb, ctx, id);
}

/**
 * Saves where the tables of a floor stand (D-229). Every table named must be an active table
 * of this floor: one moved or archived meanwhile is a conflict, and nothing is saved.
 */
export async function arrangeFloor(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  id: string,
  input: FloorLayoutInput,
  now: number,
  actor: AuditActor,
) {
  const floor = await getFloor(tdb, ctx, id, 'table.manage');
  if (floor.branchId !== branchId) throw errors.notFound('Floor');
  if (floor.status === 'archived') throw errors.conflict('Restore the floor before arranging it');
  await requireUsable(tdb, now);
  await runBatch(tdb.db, [
    batchAssertion(tdb.db, 'layout_tables', repo.allOnFloorSql(tdb, id, input.tables)),
    repo.setPositions(tdb, id, input.tables),
    repo.updateFloor(tdb, id, { arrangedAt: now, updatedAt: now }),
    audit(tdb, actor, 'floor.arranged', id, now, { tables: input.tables.length }),
  ]).catch((error: unknown) => {
    if (isBatchAssertionFailure(error)) {
      throw errors.conflict('The tables of this floor changed. Load the floor and arrange again');
    }
    throw error;
  });
  return getFloor(tdb, ctx, id);
}

// ---------------------------------------------------------------- tables

async function activeFloorIn(tdb: TenantDb, ctx: TenantContext, floorId: string, branchId: string) {
  const floor = isUuid(floorId) ? await repo.findFloor(tdb, floorId) : undefined;
  if (!floor || floor.branchId !== branchId || floor.status !== 'active') {
    throw errors.validation([
      { path: 'floorId', message: 'Choose an active floor of this outlet' },
    ]);
  }
  authorizeIn(ctx, 'table.manage', branchId, 'Floor');
  return floor;
}

function newQr(tableId: string, branchId: string, now: number) {
  return {
    id: newId(),
    tableId,
    branchId,
    token: randomToken(24),
    revokedAt: null,
    createdAt: now,
  };
}

export async function createTable(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  input: CreateTableInput,
  now: number,
  actor: AuditActor,
) {
  const branch = await activeBranch(tdb, ctx, branchId, 'table.manage');
  requireActiveBranch(branch);
  await activeFloorIn(tdb, ctx, input.floorId, branchId);
  const cap = await tableCapacity(tdb, now);
  const row = {
    id: newId(),
    branchId,
    floorId: input.floorId,
    code: input.code,
    seats: input.seats,
    sortOrder: input.sortOrder ?? (await repo.nextTableSort(tdb, input.floorId)),
    status: 'active' as const,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  const qr = newQr(row.id, branchId, now);
  await runBatch(tdb.db, [
    ...(cap.guard ? [cap.guard] : []),
    repo.insertTable(tdb, row),
    repo.insertQr(tdb, qr),
    audit(tdb, actor, 'table.created', row.id, now, {
      branchId,
      code: row.code,
      seats: row.seats,
    }),
  ]).catch((e: unknown) => conflicts(e, cap));
  return getTable(tdb, ctx, row.id);
}

export async function updateTable(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  input: UpdateTableInput,
  now: number,
  actor: AuditActor,
) {
  const { table: current } = await getTable(tdb, ctx, id, 'table.manage');
  if (current.status === 'archived') throw errors.conflict('Restore the table before editing it');
  if (input.floorId !== undefined && input.floorId !== current.floorId) {
    await activeFloorIn(tdb, ctx, input.floorId, current.branchId);
  }
  await requireUsable(tdb, now);
  // On another floor its old place means nothing: it is placed afresh there.
  const moved = input.floorId !== undefined && input.floorId !== current.floorId;
  const patch = {
    ...withoutUndefined(input),
    ...(moved ? { posX: null, posY: null } : {}),
    updatedAt: now,
  };
  const diff = changes(current, patch);
  if (Object.keys(diff).length === 0) return getTable(tdb, ctx, id);
  await runBatch(tdb.db, [
    repo.updateTable(tdb, id, patch),
    audit(tdb, actor, 'table.updated', id, now, { changes: diff }),
  ]).catch((e: unknown) => conflicts(e));
  return getTable(tdb, ctx, id);
}

/**
 * Archive or restore a table. While archived its QR code shows nothing; restoring brings
 * the same printed code back. Restoring needs room on the plan and an active floor.
 */
export async function setTableArchived(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  archived: boolean,
  now: number,
  actor: AuditActor,
) {
  const { table: current } = await getTable(tdb, ctx, id, 'table.manage');
  if ((current.status === 'archived') === archived) return getTable(tdb, ctx, id);
  let cap: Capacity | undefined;
  if (!archived) {
    requireActiveBranch(await getBranch(tdb, current.branchId));
    const floor = await repo.findFloor(tdb, current.floorId);
    if (floor?.status !== 'active') {
      throw errors.conflict('Restore the floor first, or move the table to another floor');
    }
    cap = await tableCapacity(tdb, now);
  }
  // A table with orders not billed is billed before it is archived (D-226).
  if (archived) {
    const gaps = await billingGaps(tdb, { tableId: id });
    if (gaps.waitingOrders.length + gaps.unbilledOrders.length > 0) {
      throw errors.billRequired(gaps.waitingOrders, gaps.unbilledOrders);
    }
  }
  await runBatch(tdb.db, [
    ...(cap?.guard ? [cap.guard] : []),
    ...(archived
      ? [batchAssertion(tdb.db, 'dining_nothing_to_bill', nothingToBillSql(tdb, { tableId: id }))]
      : []),
    repo.updateTable(tdb, id, {
      status: archived ? 'archived' : 'active',
      archivedAt: archived ? now : null,
      updatedAt: now,
    }),
    // An archived table has no waiter; restoring does not bring the old one back.
    // Archiving also ends the table's sitting: its guests' phones stop being at the table.
    ...(archived
      ? [
          // Events first: the sitting is found while it is still open.
          realtime.outboxEvent(
            tdb,
            {
              branchId: current.branchId,
              diningSessionId: realtime.openSessionIdSql(tdb, id),
              type: 'dining.closed',
              entity: { type: 'table', id },
              data: { tableCode: current.code, reason: 'table_archived' },
            },
            now,
          ),
          realtime.outboxEvent(
            tdb,
            {
              branchId: current.branchId,
              type: 'assignment.changed',
              entity: { type: 'table', id },
              data: { tableCode: current.code, waiterMembershipId: null },
            },
            now,
          ),
          releaseActive(tdb, { tableId: id }, 'table_archived', actor.userId, now),
          ...closeOpen(tdb, { tableId: id }, 'table_archived', null, now),
        ]
      : []),
    audit(tdb, actor, archived ? 'table.archived' : 'table.restored', id, now),
  ]).catch((e: unknown) => conflicts(e, cap));
  return getTable(tdb, ctx, id);
}

/**
 * A new QR code for the table; the old one stops working at once (e.g. a code was copied
 * or a sticker damaged). Both changes are one batch, and the partial unique index allows
 * only one working code per table, so concurrent requests cannot leave two.
 */
export async function regenerateQr(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  now: number,
  actor: AuditActor,
) {
  const { table } = await getTable(tdb, ctx, id, 'table.manage');
  if (table.status === 'archived') throw errors.conflict('Restore the table first');
  await requireUsable(tdb, now);
  const qr = newQr(table.id, table.branchId, now);
  await runBatch(tdb.db, [
    repo.revokeQr(tdb, table.id, now),
    repo.insertQr(tdb, qr),
    audit(tdb, actor, 'table.qr_regenerated', table.id, now, { code: table.code }),
  ]);
  return getTable(tdb, ctx, id);
}
