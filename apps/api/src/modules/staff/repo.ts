import { rolesNotified, type StaffNotificationKind } from '@dinegrid/shared';
import { desc, eq, inArray, is, isNull, lt, SQL, sql } from 'drizzle-orm';
import {
  branchSettings,
  diningSessions,
  diningTables,
  membershipBranches,
  memberships,
  orders,
  staffDuty,
  staffNotificationPrefs,
  staffNotifications,
  tableAssignments,
  users,
} from '../../db/schema';
import { qualified } from '../../db/schema/helpers';
import type { TenantDb } from '../../db/tenant';
import { newId } from '../../lib/id';
import { eligibleWaiterSql } from '../assignments/repo';
import * as realtime from '../realtime/repo';

/**
 * Staff on duty, automatic waiter assignment and staff notifications (D-210). Everything
 * here is written as statements for the batch of the change that causes it, so a table is
 * given a waiter, and staff are told, exactly when the change is stored.
 */

type Value = string | number | null | SQL;
const v = (x: Value) => (is(x, SQL) ? sql`(${x})` : sql`${x}`);
const list = (values: readonly string[]) => sql.raw(values.map((r) => `'${r}'`).join(', '));

// ---------------------------------------------------------------- reading helpers

/** 1 while the outlet gives tables automatically (the default), else 0. */
function autoAssignOnSql(tdb: TenantDb, branchId: string): SQL {
  return sql`coalesce((SELECT bs.auto_assign_waiters FROM ${branchSettings} bs
    WHERE bs.tenant_id = ${tdb.tenantId} AND bs.branch_id = ${branchId}), 1) = 1`;
}

/** 1 when every member who handles table events hears them, not just the table's waiter. */
function broadcastSql(tdb: TenantDb, branchId: string): SQL {
  return sql`coalesce((SELECT bs.staff_alerts = 'everyone' FROM ${branchSettings} bs
    WHERE bs.tenant_id = ${tdb.tenantId} AND bs.branch_id = ${branchId}), 0) = 1`;
}

/** The table's active waiter (membership id), or NULL. */
function waiterOfSql(tdb: TenantDb, tableId: Value): SQL {
  return sql`(SELECT ta.waiter_membership_id FROM ${tableAssignments} ta
    WHERE ta.tenant_id = ${tdb.tenantId} AND ta.table_id = ${v(tableId)} AND ta.released_at IS NULL)`;
}

function openSittingSql(tdb: TenantDb, tableId: string, column: 'id' | 'opened_at'): SQL {
  return sql`(SELECT ds.${sql.raw(column)} FROM ${diningSessions} ds
    WHERE ds.tenant_id = ${tdb.tenantId} AND ds.table_id = ${tableId} AND ds.status = 'open')`;
}

/** SQL for the table an order was placed at. */
export function orderTableSql(tdb: TenantDb, orderId: string): SQL {
  return sql`SELECT o.table_id FROM ${orders} o WHERE o.tenant_id = ${tdb.tenantId} AND o.id = ${orderId}`;
}

export function tableCodeSql(tdb: TenantDb, tableId: string): SQL {
  return sql`SELECT dt.code FROM ${diningTables} dt
    WHERE dt.tenant_id = ${tdb.tenantId} AND dt.id = ${tableId}`;
}

// ---------------------------------------------------------------- notifications

export type NotifyTarget =
  /** The table's waiter; everyone who handles the kind too when the outlet broadcasts or the table has no waiter. */
  | { table: Value }
  /** One member (still only if they may receive the kind in the outlet). */
  | { member: Value }
  /** Everyone in the outlet who handles the kind. */
  | { everyone: true };

export type NotifyInput = {
  branchId: string;
  kind: StaffNotificationKind;
  /** Same key, same recipient: one notification (`INSERT OR IGNORE`). */
  dedupeKey: Value;
  entity: { type: string; id: string };
  data: { tableCode?: Value; orderNumber?: Value; requestKind?: Value };
  target: NotifyTarget;
  /** The person who made the change is not told about it. */
  exceptUserId?: string | null;
  when?: SQL;
};

/**
 * One notification per recipient: active members with an active account who work in the
 * outlet, whose role handles the kind (NOTIFICATION_KIND_PERMISSIONS), who have not muted
 * it, and whom the target reaches. The recipients are read when the batch runs.
 */
export function notify(tdb: TenantDb, n: NotifyInput, now: number) {
  const t = n.target;
  let audience: SQL;
  if ('member' in t) audience = sql`m.id = ${v(t.member)}`;
  else if ('everyone' in t) audience = sql`1 = 1`;
  else {
    const waiter = waiterOfSql(tdb, t.table);
    audience = sql`(m.id = ${waiter} OR ${waiter} IS NULL OR ${broadcastSql(tdb, n.branchId)})`;
  }
  const data = sql`json_object('tableCode', ${v(n.data.tableCode ?? null)},
    'orderNumber', ${v(n.data.orderNumber ?? null)}, 'requestKind', ${v(n.data.requestKind ?? null)})`;
  const except = n.exceptUserId ? sql`AND m.user_id <> ${n.exceptUserId}` : sql``;
  const when = n.when ? sql`AND ${n.when}` : sql``;
  // Columns in schema order (Drizzle names them all for INSERT … SELECT).
  return tdb.db
    .insert(staffNotifications)
    .select(
      sql`SELECT ${newId()}, m.id, ${tdb.tenantId}, ${n.branchId}, ${n.kind}, ${v(n.dedupeKey)},
        ${n.entity.type}, ${n.entity.id}, ${data}, ${now}, NULL
      FROM ${memberships} m JOIN ${users} u ON u.id = m.user_id
      WHERE m.tenant_id = ${tdb.tenantId} AND m.status = 'active' AND u.status = 'active'
        AND m.role IN (${list(rolesNotified(n.kind))})
        AND (m.all_branches = 1 OR EXISTS (
          SELECT 1 FROM ${membershipBranches} mb
          WHERE mb.membership_id = m.id AND mb.tenant_id = m.tenant_id AND mb.branch_id = ${n.branchId}
        ))
        AND NOT EXISTS (
          SELECT 1 FROM ${staffNotificationPrefs} p, json_each(p.muted) j
          WHERE p.membership_id = m.id AND p.tenant_id = m.tenant_id AND j.value = ${n.kind}
        )
        AND ${audience} ${except} ${when}`,
    )
    .onConflictDoNothing();
}

/** Outlets a member's notifications may come from (undefined: all of them). */
export type BranchFilter = string[] | undefined;

function branchCondition(branches: BranchFilter) {
  return branches === undefined ? undefined : inArray(staffNotifications.branchId, branches);
}

export function listNotifications(
  tdb: TenantDb,
  membershipId: string,
  q: { branches: BranchFilter; unread: boolean; limit: number; cursor?: string | undefined },
) {
  return tdb.db
    .select()
    .from(staffNotifications)
    .where(
      tdb.scope(
        staffNotifications.tenantId,
        eq(staffNotifications.recipientMembershipId, membershipId),
        branchCondition(q.branches),
        q.unread ? isNull(staffNotifications.readAt) : undefined,
        q.cursor === undefined ? undefined : lt(staffNotifications.id, q.cursor),
      ),
    )
    .orderBy(desc(staffNotifications.id))
    .limit(q.limit)
    .all();
}

export async function countUnread(tdb: TenantDb, membershipId: string, branches: BranchFilter) {
  const row = await tdb.db
    .select({ n: sql<number>`count(*)` })
    .from(staffNotifications)
    .where(
      tdb.scope(
        staffNotifications.tenantId,
        eq(staffNotifications.recipientMembershipId, membershipId),
        branchCondition(branches),
        isNull(staffNotifications.readAt),
      ),
    )
    .get();
  return Number(row?.n ?? 0);
}

/** Marks a member's notifications read: the listed ones, or all (of the given outlets). */
export function markRead(
  tdb: TenantDb,
  membershipId: string,
  which: { ids: string[] } | { branches: BranchFilter },
  now: number,
) {
  return tdb.db
    .update(staffNotifications)
    .set({ readAt: now })
    .where(
      tdb.scope(
        staffNotifications.tenantId,
        eq(staffNotifications.recipientMembershipId, membershipId),
        isNull(staffNotifications.readAt),
        'ids' in which
          ? inArray(staffNotifications.id, which.ids)
          : branchCondition(which.branches),
      ),
    )
    .run();
}

export async function findPrefs(tdb: TenantDb, membershipId: string) {
  const row = await tdb.db
    .select()
    .from(staffNotificationPrefs)
    .where(
      tdb.scope(
        staffNotificationPrefs.tenantId,
        eq(staffNotificationPrefs.membershipId, membershipId),
      ),
    )
    .get();
  return row?.muted ?? [];
}

export function savePrefs(tdb: TenantDb, membershipId: string, muted: string[], now: number) {
  return tdb.db
    .insert(staffNotificationPrefs)
    .values(
      tdb.row<typeof staffNotificationPrefs.$inferInsert>({ membershipId, muted, updatedAt: now }),
    )
    .onConflictDoUpdate({
      target: staffNotificationPrefs.membershipId,
      set: { muted, updatedAt: now },
    })
    .run();
}

// ---------------------------------------------------------------- duty

export async function isOnDuty(tdb: TenantDb, membershipId: string, branchId: string) {
  const row = await tdb.db
    .select({ since: staffDuty.since })
    .from(staffDuty)
    .where(
      tdb.scope(
        staffDuty.tenantId,
        eq(staffDuty.membershipId, membershipId),
        eq(staffDuty.branchId, branchId),
      ),
    )
    .get();
  return row !== undefined;
}

export function goOnDuty(
  tdb: TenantDb,
  membershipId: string,
  branchId: string,
  byUserId: string | null,
  now: number,
) {
  return tdb.db
    .insert(staffDuty)
    .values(
      tdb.row<typeof staffDuty.$inferInsert>({
        membershipId,
        branchId,
        since: now,
        setByUserId: byUserId,
      }),
    )
    .onConflictDoNothing();
}

export function goOffDuty(tdb: TenantDb, membershipId: string, branchId: string) {
  return tdb.db
    .delete(staffDuty)
    .where(
      tdb.scope(
        staffDuty.tenantId,
        eq(staffDuty.membershipId, membershipId),
        eq(staffDuty.branchId, branchId),
      ),
    );
}

/** Active tables of the outlet that have guests seated and no waiter. */
export function unstaffedTables(tdb: TenantDb, branchId: string, limit: number) {
  return tdb.db
    .select({ tableId: diningSessions.tableId })
    .from(diningSessions)
    .where(
      tdb.scope(
        diningSessions.tenantId,
        eq(diningSessions.branchId, branchId),
        eq(diningSessions.status, 'open'),
        sql`NOT EXISTS (SELECT 1 FROM ${tableAssignments} ta
          WHERE ta.tenant_id = ${diningSessions.tenantId} AND ta.table_id = ${diningSessions.tableId}
            AND ta.released_at IS NULL)`,
      ),
    )
    .limit(limit)
    .all();
}

/** A member's active assignments in an outlet, with whether guests are seated there. */
export function assignmentsOf(tdb: TenantDb, membershipId: string, branchId: string) {
  return tdb.db
    .select({
      id: tableAssignments.id,
      tableId: tableAssignments.tableId,
      seated: sql<number>`EXISTS (SELECT 1 FROM ${diningSessions} ds
        WHERE ds.tenant_id = ${qualified(tableAssignments.tenantId)}
          AND ds.table_id = ${qualified(tableAssignments.tableId)}
          AND ds.status = 'open')`,
    })
    .from(tableAssignments)
    .where(
      tdb.scope(
        tableAssignments.tenantId,
        eq(tableAssignments.waiterMembershipId, membershipId),
        eq(tableAssignments.branchId, branchId),
        isNull(tableAssignments.releasedAt),
      ),
    )
    .all();
}

export async function countExisting(tdb: TenantDb, assignmentIds: string[]) {
  if (assignmentIds.length === 0) return 0;
  const row = await tdb.db
    .select({ n: sql<number>`count(*)` })
    .from(tableAssignments)
    .where(tdb.scope(tableAssignments.tenantId, inArray(tableAssignments.id, assignmentIds)))
    .get();
  return Number(row?.n ?? 0);
}

// ---------------------------------------------------------------- automatic assignment

/**
 * The on-duty member who should take the next table of an outlet: an eligible server
 * (`eligibleWaiterSql`), preferring `prefer` (a waiter who is already at the table), then
 * the fewest tables with guests seated, then the fewest tables overall, then whoever was
 * given a table longest ago. NULL when nobody is on duty.
 */
function candidateSql(tdb: TenantDb, branchId: string, prefer: string | null): SQL {
  const mine = sql`a.tenant_id = ${tdb.tenantId} AND a.branch_id = ${branchId}
    AND a.waiter_membership_id = d.membership_id`;
  return sql`SELECT d.membership_id FROM ${staffDuty} d
    WHERE d.tenant_id = ${tdb.tenantId} AND d.branch_id = ${branchId}
      AND ${eligibleWaiterSql(tdb, sql`d.membership_id`, branchId)}
    ORDER BY (d.membership_id = ${prefer ?? ''}) DESC,
      (SELECT count(*) FROM ${tableAssignments} a WHERE ${mine} AND a.released_at IS NULL
        AND EXISTS (SELECT 1 FROM ${diningSessions} s WHERE s.tenant_id = a.tenant_id
          AND s.table_id = a.table_id AND s.status = 'open')),
      (SELECT count(*) FROM ${tableAssignments} a WHERE ${mine} AND a.released_at IS NULL),
      coalesce((SELECT max(a.assigned_at) FROM ${tableAssignments} a WHERE ${mine}), 0),
      d.membership_id
    LIMIT 1`;
}

/**
 * Fallback for orders staff take (D-225): when nobody is on duty, the outlet's least busy
 * member who may serve its tables, waiters before owners and managers. NULL when the outlet
 * has no such member.
 */
function anyServerSql(tdb: TenantDb, branchId: string): SQL {
  const mine = sql`a.tenant_id = ${tdb.tenantId} AND a.branch_id = ${branchId}
    AND a.waiter_membership_id = m.id`;
  return sql`SELECT m.id FROM ${memberships} m
    WHERE m.tenant_id = ${tdb.tenantId}
      AND ${eligibleWaiterSql(tdb, sql`m.id`, branchId)}
    ORDER BY (m.role = 'waiter') DESC,
      (SELECT count(*) FROM ${tableAssignments} a WHERE ${mine} AND a.released_at IS NULL
        AND EXISTS (SELECT 1 FROM ${diningSessions} s WHERE s.tenant_id = a.tenant_id
          AND s.table_id = a.table_id AND s.status = 'open')),
      (SELECT count(*) FROM ${tableAssignments} a WHERE ${mine} AND a.released_at IS NULL),
      coalesce((SELECT max(a.assigned_at) FROM ${tableAssignments} a WHERE ${mine}), 0),
      m.id
    LIMIT 1`;
}

export type AutoAssignInput = {
  branchId: string;
  tableId: string;
  /** A member to prefer if on duty (e.g. the waiter who took the order). */
  prefer?: string | null;
  /** The assignment this one replaces (a waiter went off duty). */
  handoverFromId?: string | null;
  /** Leave out the outbox event (the caller sends its own). */
  quiet?: boolean;
  /**
   * An order staff took (D-225): assign even when the outlet does not assign automatically,
   * and when nobody is on duty fall back to the outlet's least busy server.
   */
  always?: boolean;
};

/**
 * Statements that give a table with guests seated to an on-duty waiter, when the outlet
 * assigns automatically and the table has no waiter. A waiter given the table automatically
 * for an earlier sitting is released first, so each sitting is shared out afresh; tables
 * that someone assigned by hand keep their waiter. When nobody is on duty, everyone who
 * assigns tables is told once per sitting. Everything is conditional and read when the
 * batch runs, so concurrent sittings never give a table two waiters (and the partial unique
 * index would refuse it anyway). `id` is the new assignment's id, if one is made.
 */
export function autoAssign(tdb: TenantDb, a: AutoAssignInput, now: number) {
  const id = newId();
  const on = a.always ? sql`1 = 1` : autoAssignOnSql(tdb, a.branchId);
  const onDuty = candidateSql(tdb, a.branchId, a.prefer ?? null);
  const candidate = a.always
    ? sql`SELECT coalesce((${onDuty}), (${anyServerSql(tdb, a.branchId)}))`
    : onDuty;
  const noWaiter = sql`NOT EXISTS (SELECT 1 FROM ${tableAssignments} ta
    WHERE ta.tenant_id = ${tdb.tenantId} AND ta.table_id = ${a.tableId} AND ta.released_at IS NULL)`;
  const seated = sql`${openSittingSql(tdb, a.tableId, 'id')} IS NOT NULL`;
  const made = sql`EXISTS (SELECT 1 FROM ${tableAssignments} WHERE ${tableAssignments.id} = ${id})`;
  const statements = [
    // An automatic assignment from an earlier sitting.
    tdb.db
      .update(tableAssignments)
      .set({ releasedAt: now, releaseReason: 'unassigned', releasedByUserId: null })
      .where(
        tdb.scope(
          tableAssignments.tenantId,
          eq(tableAssignments.tableId, a.tableId),
          isNull(tableAssignments.releasedAt),
          isNull(tableAssignments.assignedByUserId),
          sql`${on}`,
          sql`${tableAssignments.assignedAt} < ${openSittingSql(tdb, a.tableId, 'opened_at')}`,
        ),
      ),
    // Columns in schema order (Drizzle names them all for INSERT … SELECT).
    tdb.db.insert(tableAssignments).select(
      sql`SELECT ${id}, ${tdb.tenantId}, ${a.branchId}, ${a.tableId}, (${candidate}), NULL,
          ${a.handoverFromId ?? null}, NULL, ${now}, NULL, NULL, NULL
        WHERE ${on} AND ${seated} AND ${noWaiter} AND (${candidate}) IS NOT NULL
          AND EXISTS (SELECT 1 FROM ${diningTables} t
            WHERE t.tenant_id = ${tdb.tenantId} AND t.id = ${a.tableId} AND t.status = 'active')`,
    ),
    notify(
      tdb,
      {
        branchId: a.branchId,
        kind: 'table.assigned',
        dedupeKey: `assign:${id}`,
        entity: { type: 'table', id: a.tableId },
        data: { tableCode: tableCodeSql(tdb, a.tableId) },
        target: {
          member: sql`SELECT ${tableAssignments.waiterMembershipId} FROM ${tableAssignments}
            WHERE ${tableAssignments.id} = ${id}`,
        },
        // Not when a new sitting went back to the waiter who had the table already.
        when: sql`${made} AND NOT EXISTS (SELECT 1 FROM ${tableAssignments} r
          WHERE r.tenant_id = ${tdb.tenantId} AND r.table_id = ${a.tableId}
            AND r.released_at = ${now} AND r.id <> ${id}
            AND r.waiter_membership_id = m.id)`,
      },
      now,
    ),
    notify(
      tdb,
      {
        branchId: a.branchId,
        kind: 'table.unstaffed',
        dedupeKey: sql`'unstaffed:' || ${openSittingSql(tdb, a.tableId, 'id')}`,
        entity: { type: 'table', id: a.tableId },
        data: { tableCode: tableCodeSql(tdb, a.tableId) },
        target: { everyone: true },
        when: sql`${on} AND ${seated} AND ${noWaiter}`,
      },
      now,
    ),
  ];
  const event = realtime.outboxEvent(
    tdb,
    {
      branchId: a.branchId,
      type: 'assignment.changed',
      entity: { type: 'table', id: a.tableId },
      data: {
        tableCode: tableCodeSql(tdb, a.tableId),
        waiterMembershipId: sql`SELECT ${tableAssignments.waiterMembershipId}
          FROM ${tableAssignments} WHERE ${tableAssignments.id} = ${id}`,
        fromMembershipId: null,
        automatic: 1,
      },
      when: made,
    },
    now,
  );
  return { id, statements: a.quiet ? statements : [...statements, event] };
}

/** Event for a change of waiter whose new waiter is read when the batch runs. */
export function tableWaiterEvent(
  tdb: TenantDb,
  branchId: string,
  tableId: string,
  fromMembershipId: string,
  now: number,
) {
  return realtime.outboxEvent(
    tdb,
    {
      branchId,
      type: 'assignment.changed',
      entity: { type: 'table', id: tableId },
      data: {
        tableCode: tableCodeSql(tdb, tableId),
        waiterMembershipId: waiterOfSql(tdb, tableId),
        fromMembershipId,
      },
    },
    now,
  );
}
