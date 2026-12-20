import { and, desc, eq, inArray, lt, ne, sql, type SQL } from 'drizzle-orm';
import {
  bills,
  branches,
  diningSessions,
  diningTables,
  guestFeedback,
  guestSessions,
  reviewSettings,
} from '../../db/schema';
import type { TenantDb } from '../../db/tenant';

export function findSettings(tdb: TenantDb) {
  return tdb.db.select().from(reviewSettings).where(tdb.scope(reviewSettings.tenantId)).get();
}

/** True when the settings are still at the version read (none saved yet: `null`). */
export function settingsAtVersionSql(tdb: TenantDb, version: number | null): SQL {
  const at = sql`SELECT 1 FROM ${reviewSettings} WHERE ${reviewSettings.tenantId} = ${tdb.tenantId}`;
  return version === null
    ? sql`NOT EXISTS (${at})`
    : sql`EXISTS (${at} AND ${reviewSettings.version} = ${version})`;
}

export function saveSettings(
  tdb: TenantDb,
  row: Omit<typeof reviewSettings.$inferInsert, 'tenantId' | 'version'>,
) {
  return tdb.db
    .insert(reviewSettings)
    .values(tdb.row<typeof reviewSettings.$inferInsert>({ ...row, version: 1 }))
    .onConflictDoUpdate({
      target: reviewSettings.tenantId,
      set: { ...row, version: sql`${reviewSettings.version} + 1` },
    });
}

/** Whether the sitting has a bill that was issued (paid or not; a cancelled one is not). */
export async function sittingHasBill(tdb: TenantDb, diningSessionId: string) {
  const row = await tdb.db
    .select({ id: bills.id })
    .from(bills)
    .where(
      tdb.scope(
        bills.tenantId,
        eq(bills.diningSessionId, diningSessionId),
        ne(bills.status, 'cancelled'),
      ),
    )
    .limit(1)
    .get();
  return row !== undefined;
}

export async function feedbackOfGuest(tdb: TenantDb, guestSessionId: string) {
  return tdb.db
    .select({ id: guestFeedback.id })
    .from(guestFeedback)
    .where(tdb.scope(guestFeedback.tenantId, eq(guestFeedback.guestSessionId, guestSessionId)))
    .get();
}

export function insertFeedback(
  tdb: TenantDb,
  row: Omit<typeof guestFeedback.$inferInsert, 'tenantId'>,
) {
  return tdb.db.insert(guestFeedback).values(tdb.row<typeof guestFeedback.$inferInsert>(row));
}

/** Newest first, in the given outlets (all outlets: `null`), before `before` when given. */
export function listFeedback(
  tdb: TenantDb,
  branchIds: string[] | null,
  limit: number,
  before: number | null,
) {
  return tdb.db
    .select({
      f: guestFeedback,
      branchName: branches.name,
      tableCode: diningTables.code,
      guestName: guestSessions.displayName,
    })
    .from(guestFeedback)
    .innerJoin(
      branches,
      and(eq(branches.id, guestFeedback.branchId), eq(branches.tenantId, guestFeedback.tenantId)),
    )
    .innerJoin(
      diningSessions,
      and(
        eq(diningSessions.id, guestFeedback.diningSessionId),
        eq(diningSessions.tenantId, guestFeedback.tenantId),
      ),
    )
    .leftJoin(
      diningTables,
      and(
        eq(diningTables.id, diningSessions.tableId),
        eq(diningTables.tenantId, guestFeedback.tenantId),
      ),
    )
    .innerJoin(
      guestSessions,
      and(
        eq(guestSessions.id, guestFeedback.guestSessionId),
        eq(guestSessions.tenantId, guestFeedback.tenantId),
      ),
    )
    .where(
      tdb.scope(
        guestFeedback.tenantId,
        branchIds === null ? undefined : inArray(guestFeedback.branchId, branchIds),
        before === null ? undefined : lt(guestFeedback.createdAt, before),
      ),
    )
    .orderBy(desc(guestFeedback.createdAt))
    .limit(limit)
    .all();
}
