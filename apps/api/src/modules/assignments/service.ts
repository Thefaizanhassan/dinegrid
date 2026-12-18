import {
  HANDOVER_MAX_TABLES,
  type AssignableWaiterDto,
  type AssignTableInput,
  type BulkHandoverInput,
  type TableAssignmentDto,
  type UnassignTableInput,
} from '@dinegrid/shared';
import { sql } from 'drizzle-orm';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import type { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { errors } from '../../lib/errors';
import { newId } from '../../lib/id';
import { can } from '../../middleware/permissions';
import { auditEntry, type AuditActor } from '../audit/service';
import { requireUsable } from '../subscriptions/service';
import { activeBranch, getTable } from '../tables/service';
import * as realtime from '../realtime/repo';
import * as staffRepo from '../staff/repo';
import * as repo from './repo';

const CHANGED_MEANWHILE =
  'The table or the waiter changed while you were working. Reload and try again.';
const NOT_ELIGIBLE = {
  path: 'waiterMembershipId',
  message: 'Choose an active waiter who works in this outlet',
};

export function toAssignmentDto(r: repo.AssignmentRow): TableAssignmentDto {
  const a = r.a;
  return {
    id: a.id,
    branchId: a.branchId,
    table: { id: a.tableId, code: r.tableCode, floorName: r.floorName },
    waiter: {
      membershipId: a.waiterMembershipId,
      userId: r.waiterUserId,
      displayName: r.waiterName,
    },
    assignedBy:
      a.assignedByUserId && r.assignedByName !== null
        ? { userId: a.assignedByUserId, displayName: r.assignedByName }
        : null,
    assignedAt: a.assignedAt,
    handoverFromId: a.handoverFromId,
    note: a.note,
    releasedAt: a.releasedAt,
    releasedBy:
      a.releasedByUserId && r.releasedByName !== null
        ? { userId: a.releasedByUserId, displayName: r.releasedByName }
        : null,
    releaseReason: a.releaseReason,
  };
}

function rethrowRace(error: unknown): never {
  if (isBatchAssertionFailure(error) || isUniqueViolation(error, 'table_assignments.table_id')) {
    throw errors.conflict(CHANGED_MEANWHILE);
  }
  throw error;
}

async function isEligible(tdb: TenantDb, membershipId: string, branchId: string) {
  const row = await tdb.db.get<{ ok: number }>(
    sql`SELECT ${repo.eligibleWaiterSql(tdb, membershipId, branchId)} AS ok`,
  );
  return row?.ok === 1;
}

async function requireEligible(tdb: TenantDb, membershipId: string, branchId: string) {
  if (!(await isEligible(tdb, membershipId, branchId))) throw errors.validation([NOT_ELIGIBLE]);
}

async function loadDto(tdb: TenantDb, id: string) {
  const row = await repo.findAssignment(tdb, id);
  if (!row) throw new Error(`assignment ${id} vanished`);
  return toAssignmentDto(row);
}

// ---------------------------------------------------------------- reading

/** Who serves which table in an outlet right now. */
export async function listBranchAssignments(tdb: TenantDb, ctx: TenantContext, branchId: string) {
  await activeBranch(tdb, ctx, branchId, 'branch.view');
  return (await repo.listActiveInBranch(tdb, branchId)).map(toAssignmentDto);
}

/** The caller's own tables (empty for members who serve none). */
export async function listMine(tdb: TenantDb, ctx: TenantContext, branchId?: string) {
  if (branchId !== undefined && !can(ctx, 'branch.view', { branchId })) {
    throw errors.notFound('Branch');
  }
  return (await repo.listActiveOfWaiter(tdb, ctx.membership.id, branchId)).map(toAssignmentDto);
}

/** Members who can be given tables in the outlet: for the assign and handover pickers. */
export async function listWaiters(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
): Promise<AssignableWaiterDto[]> {
  await activeBranch(tdb, ctx, branchId, 'branch.view');
  if (!can(ctx, 'table.assign', { branchId }) && !can(ctx, 'table.handover.own', { branchId })) {
    throw errors.forbidden();
  }
  const rows = await repo.listEligibleWaiters(tdb, branchId);
  return rows.map((r) => ({
    ...r,
    activeTables: Number(r.activeTables),
    busyTables: Number(r.busyTables),
    onDuty: Number(r.onDuty) === 1,
  }));
}

/** A table's assignment history, newest first. */
export async function tableHistory(
  tdb: TenantDb,
  ctx: TenantContext,
  tableId: string,
  query: { limit: number; cursor?: string | undefined },
) {
  await getTable(tdb, ctx, tableId, 'table.assign');
  const rows = await repo.history(tdb, tableId, query.limit + 1, query.cursor);
  const page = rows.slice(0, query.limit);
  return {
    assignments: page.map(toAssignmentDto),
    nextCursor: rows.length > query.limit ? (page.at(-1)?.a.id ?? null) : null,
  };
}

// ---------------------------------------------------------------- changes

/**
 * Gives a table to a waiter, or hands it over when it already has one. Anyone with
 * `table.assign` may do either; the table's own waiter may hand it over (`table.handover.own`).
 * One batch: guards (waiter still eligible, table still active, current assignment still
 * active), release of the current assignment, the new assignment and the audit entry.
 */
/** The outbox event for a change of waiter at one table (staff screens of the outlet). */
function assignmentEvent(
  tdb: TenantDb,
  branchId: string,
  tableId: string,
  data: { tableCode?: string; waiterMembershipId: string | null; fromMembershipId: string | null },
  now: number,
) {
  return realtime.outboxEvent(
    tdb,
    { branchId, type: 'assignment.changed', entity: { type: 'table', id: tableId }, data },
    now,
  );
}

/** Tells a waiter they were given a table (not when they took it themselves; D-210). */
function assignedNotice(
  tdb: TenantDb,
  branchId: string,
  tableId: string,
  tableCode: string | null,
  assignmentId: string,
  waiterMembershipId: string,
  actor: AuditActor,
  now: number,
) {
  return staffRepo.notify(
    tdb,
    {
      branchId,
      kind: 'table.assigned',
      dedupeKey: `assign:${assignmentId}`,
      entity: { type: 'table', id: tableId },
      data: {
        tableCode: tableCode ?? staffRepo.tableCodeSql(tdb, tableId),
      },
      target: { member: waiterMembershipId },
      exceptUserId: actor.userId,
    },
    now,
  );
}

export async function assignTable(
  tdb: TenantDb,
  ctx: TenantContext,
  tableId: string,
  input: AssignTableInput,
  now: number,
  actor: AuditActor,
) {
  const { table } = await getTable(tdb, ctx, tableId);
  const branchId = table.branchId;
  if (table.status !== 'active') throw errors.conflict('Restore the table first');
  const current = await repo.findActiveForTable(tdb, tableId);
  if (
    input.currentAssignmentId !== undefined &&
    input.currentAssignmentId !== (current?.id ?? null)
  ) {
    throw errors.conflict(CHANGED_MEANWHILE, { currentAssignmentId: current?.id ?? null });
  }
  const mayAssign = can(ctx, 'table.assign', { branchId });
  const ownTable =
    current?.waiterMembershipId === ctx.membership.id &&
    can(ctx, 'table.handover.own', { branchId });
  if (!mayAssign && !ownTable) throw errors.forbidden();
  if (current?.waiterMembershipId === input.waiterMembershipId) return loadDto(tdb, current.id);

  await requireEligible(tdb, input.waiterMembershipId, branchId);
  await requireUsable(tdb, now);

  const id = newId();
  const note = input.note ?? null;
  await runBatch(tdb.db, [
    batchAssertion(
      tdb.db,
      'waiter_eligible',
      repo.eligibleWaiterSql(tdb, input.waiterMembershipId, branchId),
    ),
    batchAssertion(tdb.db, 'table_active', repo.activeTableSql(tdb, tableId)),
    ...(current
      ? [
          batchAssertion(tdb.db, 'assignment_current', repo.stillActiveSql(tdb, [current.id])),
          repo.releaseActive(tdb, { assignmentIds: [current.id] }, 'handover', actor.userId, now),
        ]
      : []),
    repo.insertAssignment(tdb, {
      id,
      branchId,
      tableId,
      waiterMembershipId: input.waiterMembershipId,
      assignedByUserId: actor.userId,
      handoverFromId: current?.id ?? null,
      note,
      assignedAt: now,
      releasedAt: null,
      releasedByUserId: null,
      releaseReason: null,
    }),
    auditEntry(
      tdb.db,
      actor,
      {
        tenantId: tdb.tenantId,
        action: current ? 'table.handed_over' : 'table.assigned',
        entityType: 'table',
        entityId: tableId,
        data: {
          assignmentId: id,
          waiterMembershipId: input.waiterMembershipId,
          ...(current
            ? { fromAssignmentId: current.id, fromMembershipId: current.waiterMembershipId }
            : {}),
          ...(note ? { note } : {}),
        },
      },
      now,
    ),
    assignmentEvent(
      tdb,
      branchId,
      tableId,
      {
        tableCode: table.code,
        waiterMembershipId: input.waiterMembershipId,
        fromMembershipId: current?.waiterMembershipId ?? null,
      },
      now,
    ),
    assignedNotice(tdb, branchId, tableId, table.code, id, input.waiterMembershipId, actor, now),
  ]).catch(rethrowRace);
  return loadDto(tdb, id);
}

/** Takes the waiter off a table without giving it to anyone (`table.assign`). Idempotent. */
export async function unassignTable(
  tdb: TenantDb,
  ctx: TenantContext,
  tableId: string,
  input: UnassignTableInput,
  now: number,
  actor: AuditActor,
) {
  const { table } = await getTable(tdb, ctx, tableId, 'table.assign');
  const current = await repo.findActiveForTable(tdb, tableId);
  if (input.currentAssignmentId !== undefined && input.currentAssignmentId !== current?.id) {
    throw errors.conflict(CHANGED_MEANWHILE, { currentAssignmentId: current?.id ?? null });
  }
  if (!current) return null;
  await requireUsable(tdb, now);
  await runBatch(tdb.db, [
    batchAssertion(tdb.db, 'assignment_current', repo.stillActiveSql(tdb, [current.id])),
    repo.releaseActive(tdb, { assignmentIds: [current.id] }, 'unassigned', actor.userId, now),
    auditEntry(
      tdb.db,
      actor,
      {
        tenantId: tdb.tenantId,
        action: 'table.unassigned',
        entityType: 'table',
        entityId: table.id,
        data: { assignmentId: current.id, waiterMembershipId: current.waiterMembershipId },
      },
      now,
    ),
    assignmentEvent(
      tdb,
      table.branchId,
      table.id,
      {
        tableCode: table.code,
        waiterMembershipId: null,
        fromMembershipId: current.waiterMembershipId,
      },
      now,
    ),
  ]).catch(rethrowRace);
  return loadDto(tdb, current.id);
}

/**
 * Hands several tables of one outlet from one waiter to another in one batch, e.g. at the
 * end of a shift. A waiter may hand over their own tables; `table.assign` may move anyone's.
 * All or nothing: if any of the tables changed meanwhile, nothing is handed over.
 */
export async function bulkHandover(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  input: BulkHandoverInput,
  now: number,
  actor: AuditActor,
) {
  const branch = await activeBranch(tdb, ctx, branchId, 'branch.view');
  if (branch.status !== 'active') throw errors.conflict('Restore the outlet first');
  const from = input.fromMembershipId ?? ctx.membership.id;
  const mayAssign = can(ctx, 'table.assign', { branchId });
  const own = from === ctx.membership.id && can(ctx, 'table.handover.own', { branchId });
  if (!mayAssign && !own) throw errors.forbidden();
  if (from === input.toMembershipId) {
    throw errors.validation([{ path: 'toMembershipId', message: 'Choose a different waiter' }]);
  }

  let current = await repo.listActiveOfWaiter(tdb, from, branchId);
  if (input.tableIds) {
    const wanted = new Set(input.tableIds);
    current = current.filter((r) => wanted.has(r.a.tableId));
    if (current.length !== wanted.size) {
      throw errors.conflict(
        'Some of these tables are not served by this waiter. Reload and try again.',
      );
    }
  }
  if (current.length === 0) return [];
  if (current.length > HANDOVER_MAX_TABLES) {
    throw errors.validation([
      { path: 'tableIds', message: `Hand over at most ${HANDOVER_MAX_TABLES} tables at once` },
    ]);
  }
  if (!(await isEligible(tdb, input.toMembershipId, branchId))) {
    throw errors.validation([{ path: 'toMembershipId', message: NOT_ELIGIBLE.message }]);
  }
  await requireUsable(tdb, now);

  const note = input.note ?? null;
  const moves = current.map((r) => ({ from: r.a, id: newId() }));
  await runBatch(tdb.db, [
    batchAssertion(
      tdb.db,
      'waiter_eligible',
      repo.eligibleWaiterSql(tdb, input.toMembershipId, branchId),
    ),
    batchAssertion(
      tdb.db,
      'assignment_current',
      repo.stillActiveSql(
        tdb,
        moves.map((m) => m.from.id),
      ),
    ),
    repo.releaseActive(
      tdb,
      { assignmentIds: moves.map((m) => m.from.id) },
      'handover',
      actor.userId,
      now,
    ),
    ...moves.flatMap((m) => [
      repo.insertAssignment(tdb, {
        id: m.id,
        branchId,
        tableId: m.from.tableId,
        waiterMembershipId: input.toMembershipId,
        assignedByUserId: actor.userId,
        handoverFromId: m.from.id,
        note,
        assignedAt: now,
        releasedAt: null,
        releasedByUserId: null,
        releaseReason: null,
      }),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'table.handed_over',
          entityType: 'table',
          entityId: m.from.tableId,
          data: {
            assignmentId: m.id,
            waiterMembershipId: input.toMembershipId,
            fromAssignmentId: m.from.id,
            fromMembershipId: from,
            bulk: true,
            ...(note ? { note } : {}),
          },
        },
        now,
      ),
      assignmentEvent(
        tdb,
        branchId,
        m.from.tableId,
        { waiterMembershipId: input.toMembershipId, fromMembershipId: from },
        now,
      ),
      assignedNotice(tdb, branchId, m.from.tableId, null, m.id, input.toMembershipId, actor, now),
    ]),
  ]).catch(rethrowRace);
  const ids = new Set(moves.map((m) => m.id));
  return (await repo.listActiveOfWaiter(tdb, input.toMembershipId, branchId))
    .filter((r) => ids.has(r.a.id))
    .map(toAssignmentDto);
}
