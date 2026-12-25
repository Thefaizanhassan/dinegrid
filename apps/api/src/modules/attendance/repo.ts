import type { MembershipRole } from '@dinegrid/shared';
import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import { branches, memberships, staffDuty, staffShifts, users } from '../../db/schema';
import type { TenantDb } from '../../db/tenant';
import { newId } from '../../lib/id';

/** Shifts: when each member started and ended work (D-243). */

type NewShift = { membershipId: string; branchId: string; viaDuty: boolean };

const openShift = (tdb: TenantDb, membershipId: string) =>
  sql`EXISTS (SELECT 1 FROM ${staffShifts} s WHERE s.tenant_id = ${tdb.tenantId}
    AND s.membership_id = ${membershipId} AND s.ended_at IS NULL)`;

/** Starts a shift, unless one is under way (they may be on duty in two outlets). */
export function startShift(tdb: TenantDb, shift: NewShift, now: number) {
  return tdb.db.insert(staffShifts).select(
    sql`SELECT ${newId()}, ${tdb.tenantId}, ${shift.membershipId}, ${shift.branchId}, ${now}, NULL,
      ${shift.viaDuty ? 1 : 0}, NULL, 1 WHERE NOT ${openShift(tdb, shift.membershipId)}`,
  );
}

/** Ends the shift under way; `max` keeps a clock step from ending it before it began. */
export function endShift(tdb: TenantDb, membershipId: string, now: number, only?: SQL) {
  return tdb.db
    .update(staffShifts)
    .set({
      endedAt: sql`max(${now}, ${staffShifts.startedAt})`,
      version: sql`${staffShifts.version} + 1`,
    })
    .where(
      tdb.scope(
        staffShifts.tenantId,
        eq(staffShifts.membershipId, membershipId),
        isNull(staffShifts.endedAt),
        only,
      ),
    );
}

/**
 * After going off duty in an outlet: the shift that duty began there ends. Still on duty
 * elsewhere, the next one starts there.
 */
export function afterDuty(tdb: TenantDb, membershipId: string, branchId: string, now: number) {
  return [
    endShift(
      tdb,
      membershipId,
      now,
      and(eq(staffShifts.branchId, branchId), eq(staffShifts.viaDuty, true)),
    ),
    tdb.db.insert(staffShifts).select(
      sql`SELECT ${newId()}, d.tenant_id, d.membership_id, d.branch_id, ${now}, NULL, 1, NULL, 1
        FROM ${staffDuty} d WHERE d.tenant_id = ${tdb.tenantId}
          AND d.membership_id = ${membershipId} AND NOT ${openShift(tdb, membershipId)}
        ORDER BY d.since LIMIT 1`,
    ),
  ];
}

/** A member who no longer works here: off duty in every outlet, and their shift ends. */
export function leaveWork(tdb: TenantDb, membershipId: string, now: number) {
  return [
    tdb.db
      .delete(staffDuty)
      .where(tdb.scope(staffDuty.tenantId, eq(staffDuty.membershipId, membershipId))),
    endShift(tdb, membershipId, now),
  ];
}

export type ShiftRow = {
  id: string;
  membershipId: string;
  name: string;
  role: MembershipRole;
  allBranches: number;
  branchId: string;
  branchName: string;
  startedAt: number;
  endedAt: number | null;
  viaDuty: number;
  corrected: number;
  version: number;
};

const SHIFTS = sql`SELECT s.id, s.membership_id AS membershipId, u.display_name AS name, m.role,
    m.all_branches AS allBranches, s.branch_id AS branchId, b.name AS branchName,
    s.started_at AS startedAt, s.ended_at AS endedAt, s.via_duty AS viaDuty,
    s.corrected_by_user_id IS NOT NULL AS corrected, s.version
  FROM ${staffShifts} s
  JOIN ${memberships} m ON m.id = s.membership_id AND m.tenant_id = s.tenant_id
  JOIN ${users} u ON u.id = m.user_id
  JOIN ${branches} b ON b.id = s.branch_id AND b.tenant_id = s.tenant_id`;

/** Shifts that started in a period, newest first. */
export function listShifts(
  tdb: TenantDb,
  where: { branchIds: readonly string[]; from: number; to: number; membershipId?: string },
  limit?: number,
) {
  return tdb.db.all<ShiftRow>(sql`${SHIFTS} WHERE s.tenant_id = ${tdb.tenantId}
    AND s.branch_id IN (SELECT value FROM json_each(${JSON.stringify(where.branchIds)}))
    AND s.started_at >= ${where.from} AND s.started_at < ${where.to}
    ${where.membershipId ? sql`AND s.membership_id = ${where.membershipId}` : sql``}
    ORDER BY s.started_at DESC, s.id ${limit === undefined ? sql`` : sql`LIMIT ${limit}`}`);
}

export async function findShift(tdb: TenantDb, id: string) {
  const rows = await tdb.db.all<ShiftRow>(
    sql`${SHIFTS} WHERE s.tenant_id = ${tdb.tenantId} AND s.id = ${id}`,
  );
  return rows[0];
}

/** The member's own shifts since a moment, and the one under way whenever it began. */
export function ownShifts(tdb: TenantDb, membershipId: string, since: number) {
  return tdb.db.all<ShiftRow>(sql`${SHIFTS} WHERE s.tenant_id = ${tdb.tenantId}
    AND s.membership_id = ${membershipId} AND (s.started_at >= ${since} OR s.ended_at IS NULL)
    ORDER BY s.started_at DESC`);
}

/** True while the member has no other shift at any moment between the two times. */
export function freeBetween(
  tdb: TenantDb,
  t: { membershipId: string; startedAt: number; endedAt: number; except?: string },
): SQL {
  return sql`NOT EXISTS (SELECT 1 FROM ${staffShifts} s WHERE s.tenant_id = ${tdb.tenantId}
    AND s.membership_id = ${t.membershipId} AND s.id <> ${t.except ?? ''}
    AND s.started_at < ${t.endedAt} AND (s.ended_at IS NULL OR s.ended_at > ${t.startedAt}))`;
}

export function shiftUnchanged(tdb: TenantDb, id: string, version: number): SQL {
  return sql`EXISTS (SELECT 1 FROM ${staffShifts} s WHERE s.tenant_id = ${tdb.tenantId}
    AND s.id = ${id} AND s.version = ${version})`;
}

export function insertShift(tdb: TenantDb, row: Omit<typeof staffShifts.$inferInsert, 'tenantId'>) {
  return tdb.db.insert(staffShifts).values(tdb.row<typeof staffShifts.$inferInsert>(row));
}

export function setShiftTimes(
  tdb: TenantDb,
  id: string,
  times: { startedAt: number; endedAt: number; correctedByUserId: string | null },
) {
  return tdb.db
    .update(staffShifts)
    .set({ ...times, version: sql`${staffShifts.version} + 1` })
    .where(tdb.scope(staffShifts.tenantId, eq(staffShifts.id, id)));
}

/** Whether they are on duty anywhere: then going off duty ends the shift. */
export async function onDutyAnywhere(tdb: TenantDb, membershipId: string) {
  const row = await tdb.db
    .select({ since: staffDuty.since })
    .from(staffDuty)
    .where(tdb.scope(staffDuty.tenantId, eq(staffDuty.membershipId, membershipId)))
    .get();
  return row !== undefined;
}
