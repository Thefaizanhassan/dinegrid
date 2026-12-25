import {
  HANDOVER_MAX_TABLES,
  kindsForRole,
  type DutyChangeDto,
  type MarkNotificationsReadInput,
  type NotificationListQuery,
  type NotificationPrefsDto,
  type NotificationPrefsInput,
  type SetDutyInput,
  type StaffNotificationDto,
  type StaffNotificationKind,
} from '@dinegrid/shared';
import { sql } from 'drizzle-orm';
import { batchAssertion } from '../../db/assert';
import { runBatch } from '../../db/client';
import type { staffNotifications } from '../../db/schema';
import type { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { errors } from '../../lib/errors';
import { can } from '../../middleware/permissions';
import { eligibleWaiterSql, releaseActive } from '../assignments/repo';
import { auditEntry, type AuditActor } from '../audit/service';
import { requireUsable } from '../subscriptions/service';
import { activeBranch } from '../tables/service';
import * as attendance from '../attendance/repo';
import * as repo from './repo';

// ---------------------------------------------------------------- duty

/**
 * Puts a member on or off duty in an outlet (D-210). Members who serve tables set their
 * own (`table.handover.own`); `table.assign` sets anyone's. Coming on duty, tables with
 * guests but no waiter are shared out among everyone on duty. Going off duty, the member's
 * tables there are released, and those with guests seated are shared out among the others
 * on duty (when the outlet assigns automatically). One batch; idempotent.
 */
export async function setDuty(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  input: SetDutyInput,
  now: number,
  actor: AuditActor,
): Promise<DutyChangeDto> {
  const branch = await activeBranch(tdb, ctx, branchId, 'branch.view');
  if (branch.status !== 'active') throw errors.conflict('Restore the outlet first');
  const membershipId = input.membershipId ?? ctx.membership.id;
  const self = membershipId === ctx.membership.id;
  if (
    !can(ctx, 'table.assign', { branchId }) &&
    !(self && can(ctx, 'table.handover.own', { branchId }))
  ) {
    throw errors.forbidden();
  }
  const unchanged = { membershipId, onDuty: input.onDuty, tablesMoved: 0, tablesReleased: 0 };
  if ((await repo.isOnDuty(tdb, membershipId, branchId)) === input.onDuty) return unchanged;
  const eligible = await tdb.db.get<{ ok: number }>(
    sql`SELECT ${eligibleWaiterSql(tdb, membershipId, branchId)} AS ok`,
  );
  if (input.onDuty && eligible?.ok !== 1) {
    throw errors.validation([
      { path: 'membershipId', message: 'Only active waiters of this outlet can go on duty' },
    ]);
  }
  await requireUsable(tdb, now);

  const audit = auditEntry(
    tdb.db,
    actor,
    {
      tenantId: tdb.tenantId,
      action: 'staff.duty_changed',
      entityType: 'membership',
      entityId: membershipId,
      data: { branchId, onDuty: input.onDuty },
    },
    now,
  );

  if (input.onDuty) {
    const waiting = await repo.unstaffedTables(tdb, branchId, HANDOVER_MAX_TABLES);
    const assigns = waiting.map((t) =>
      repo.autoAssign(tdb, { branchId, tableId: t.tableId, prefer: membershipId }, now),
    );
    await runBatch(tdb.db, [
      batchAssertion(tdb.db, 'waiter_eligible', eligibleWaiterSql(tdb, membershipId, branchId)),
      repo.goOnDuty(tdb, membershipId, branchId, actor.userId, now),
      attendance.startShift(tdb, { membershipId, branchId, viaDuty: true }, now),
      audit,
      ...assigns.flatMap((a) => a.statements),
    ]);
    const moved = await repo.countExisting(
      tdb,
      assigns.map((a) => a.id),
    );
    return { ...unchanged, tablesMoved: moved };
  }

  const current = (await repo.assignmentsOf(tdb, membershipId, branchId)).slice(
    0,
    HANDOVER_MAX_TABLES,
  );
  const seated = current.filter((a) => a.seated === 1);
  const assigns = seated.map((a) =>
    repo.autoAssign(tdb, { branchId, tableId: a.tableId, handoverFromId: a.id, quiet: true }, now),
  );
  await runBatch(tdb.db, [
    repo.goOffDuty(tdb, membershipId, branchId),
    ...attendance.afterDuty(tdb, membershipId, branchId, now),
    audit,
    ...(current.length > 0
      ? [
          releaseActive(
            tdb,
            { assignmentIds: current.map((a) => a.id) },
            'unassigned',
            actor.userId,
            now,
          ),
        ]
      : []),
    ...assigns.flatMap((a) => a.statements),
    ...current.map((a) => repo.tableWaiterEvent(tdb, branchId, a.tableId, membershipId, now)),
  ]);
  const moved = await repo.countExisting(
    tdb,
    assigns.map((a) => a.id),
  );
  return { ...unchanged, tablesMoved: moved, tablesReleased: current.length - moved };
}

// ---------------------------------------------------------------- notifications

type NotificationRow = typeof staffNotifications.$inferSelect;

function toNotificationDto(r: NotificationRow): StaffNotificationDto {
  const d = r.data;
  return {
    id: r.id,
    kind: r.kind,
    branchId: r.branchId,
    entity: { type: r.entityType, id: r.entityId },
    tableCode: typeof d.tableCode === 'string' ? d.tableCode : null,
    orderNumber: typeof d.orderNumber === 'number' ? d.orderNumber : null,
    requestKind: typeof d.requestKind === 'string' ? d.requestKind : null,
    createdAt: r.createdAt,
    readAt: r.readAt,
  };
}

/** The outlets whose notifications a member sees: one asked for, or all they work in. */
function branchesFor(ctx: TenantContext): repo.BranchFilter {
  return ctx.membership.allBranches ? undefined : ctx.membership.branchIds;
}

/** One outlet of this restaurant the member works in (404 otherwise), or all of theirs. */
async function branchFilter(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId?: string,
): Promise<repo.BranchFilter> {
  if (branchId === undefined) return branchesFor(ctx);
  await activeBranch(tdb, ctx, branchId, 'branch.view');
  return [branchId];
}

export async function listNotifications(
  tdb: TenantDb,
  ctx: TenantContext,
  query: NotificationListQuery,
) {
  const branches = await branchFilter(tdb, ctx, query.branchId);
  const [rows, unread] = await Promise.all([
    repo.listNotifications(tdb, ctx.membership.id, {
      branches,
      unread: query.unread === '1',
      limit: query.limit + 1,
      cursor: query.cursor,
    }),
    repo.countUnread(tdb, ctx.membership.id, branches),
  ]);
  const page = rows.slice(0, query.limit);
  return {
    notifications: page.map(toNotificationDto),
    unread,
    nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
  };
}

/** Marks the caller's own notifications read; anyone else's ids are ignored. */
export async function markRead(
  tdb: TenantDb,
  ctx: TenantContext,
  input: MarkNotificationsReadInput,
  now: number,
) {
  const branches = await branchFilter(tdb, ctx, 'branchId' in input ? input.branchId : undefined);
  await repo.markRead(
    tdb,
    ctx.membership.id,
    'ids' in input ? { ids: input.ids } : { branches },
    now,
  );
  return { unread: await repo.countUnread(tdb, ctx.membership.id, branchesFor(ctx)) };
}

export async function getPrefs(tdb: TenantDb, ctx: TenantContext): Promise<NotificationPrefsDto> {
  const available = kindsForRole(ctx.membership.role);
  const muted = (await repo.findPrefs(tdb, ctx.membership.id)) as StaffNotificationKind[];
  return { available, muted: muted.filter((k) => available.includes(k)) };
}

/** A member's own choice of what they hear; kinds their role never receives are refused. */
export async function savePrefs(
  tdb: TenantDb,
  ctx: TenantContext,
  input: NotificationPrefsInput,
  now: number,
): Promise<NotificationPrefsDto> {
  const available = kindsForRole(ctx.membership.role);
  if (input.muted.some((k) => !available.includes(k))) {
    throw errors.validation([{ path: 'muted', message: 'Your role does not receive that' }]);
  }
  await repo.savePrefs(tdb, ctx.membership.id, input.muted, now);
  return { available, muted: input.muted };
}
