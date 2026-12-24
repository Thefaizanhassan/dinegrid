import type { FeedbackKind, FeedbackStatus } from '@dinegrid/shared';
import { and, desc, eq, gte, inArray, lt, ne, sql, type SQL } from 'drizzle-orm';
import {
  bills,
  branches,
  diningSessions,
  diningTables,
  guestFeedback,
  guestSessions,
  reviewSettings,
  users,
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

export type FeedbackFilter = {
  id?: string | undefined;
  limit: number;
  before?: number | undefined;
  branchId?: string | undefined;
  kind?: FeedbackKind | undefined;
  status?: FeedbackStatus | undefined;
};
export type FeedbackRow = Awaited<ReturnType<typeof listFeedback>>[number];

/** Newest first, in the given outlets (all outlets: `null`), before `before` when given. */
export function listFeedback(tdb: TenantDb, branchIds: string[] | null, q: FeedbackFilter) {
  return tdb.db
    .select({
      f: guestFeedback,
      branchName: branches.name,
      tableCode: diningTables.code,
      guestName: guestSessions.displayName,
      handledByName: users.displayName,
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
    .leftJoin(users, eq(users.id, guestFeedback.handledByUserId))
    .where(
      tdb.scope(
        guestFeedback.tenantId,
        branchIds === null ? undefined : inArray(guestFeedback.branchId, branchIds),
        q.id === undefined ? undefined : eq(guestFeedback.id, q.id),
        q.before === undefined ? undefined : lt(guestFeedback.createdAt, q.before),
        q.branchId === undefined ? undefined : eq(guestFeedback.branchId, q.branchId),
        q.kind === undefined ? undefined : eq(guestFeedback.kind, q.kind),
        q.status === undefined ? undefined : eq(guestFeedback.status, q.status),
      ),
    )
    .orderBy(desc(guestFeedback.createdAt))
    .limit(q.limit)
    .all();
}

export function feedbackAtSql(tdb: TenantDb, id: string, version: number): SQL {
  return sql`EXISTS (SELECT 1 FROM ${guestFeedback} WHERE ${guestFeedback.tenantId} = ${tdb.tenantId}
    AND ${guestFeedback.id} = ${id} AND ${guestFeedback.version} = ${version})`;
}

export function updateFeedback(
  tdb: TenantDb,
  id: string,
  set: { status: FeedbackStatus; note: string | null; handledByUserId: string; handledAt: number },
) {
  return tdb.db
    .update(guestFeedback)
    .set({ ...set, version: sql`${guestFeedback.version} + 1` })
    .where(tdb.scope(guestFeedback.tenantId, eq(guestFeedback.id, id)));
}

const inOutlets = (branchIds: string[] | null) =>
  branchIds === null ? undefined : inArray(guestFeedback.branchId, branchIds);
/** An average in hundredths of a star; null when nobody rated. */
const centi = (c: SQL) => sql<number | null>`cast(round(avg(${c}) * 100) AS INTEGER)`;

/** Count and averages of the feedback sent from `from` up to `to`. */
export async function figures(tdb: TenantDb, branchIds: string[] | null, from: number, to: number) {
  const row = await tdb.db
    .select({
      count: sql<number>`count(*)`,
      overall: centi(sql`${guestFeedback.rating}`),
      food: centi(sql`${guestFeedback.food}`),
      service: centi(sql`${guestFeedback.service}`),
      ambience: centi(sql`${guestFeedback.ambience}`),
    })
    .from(guestFeedback)
    .where(
      tdb.scope(
        guestFeedback.tenantId,
        inOutlets(branchIds),
        gte(guestFeedback.createdAt, from),
        lt(guestFeedback.createdAt, to),
      ),
    )
    .get();
  return row ?? { count: 0, overall: null, food: null, service: null, ambience: null };
}

export function starCounts(tdb: TenantDb, branchIds: string[] | null, from: number) {
  return tdb.db
    .select({ rating: guestFeedback.rating, count: sql<number>`count(*)` })
    .from(guestFeedback)
    .where(
      tdb.scope(guestFeedback.tenantId, inOutlets(branchIds), gte(guestFeedback.createdAt, from)),
    )
    .groupBy(guestFeedback.rating)
    .all();
}

/** Seven-day groups counted from `from`: 0 is the first week. */
export function weekly(tdb: TenantDb, branchIds: string[] | null, from: number) {
  // Cast: a bound number may arrive as a decimal, and the week must be a whole one.
  const week = sql<number>`cast((${guestFeedback.createdAt} - ${from}) / 604800000 AS INTEGER)`;
  return tdb.db
    .select({
      week,
      count: sql<number>`count(*)`,
      average: centi(sql`${guestFeedback.rating}`),
    })
    .from(guestFeedback)
    .where(
      tdb.scope(guestFeedback.tenantId, inOutlets(branchIds), gte(guestFeedback.createdAt, from)),
    )
    .groupBy(sql`1`)
    .all();
}

export function openComplaints(tdb: TenantDb, branchIds: string[] | null) {
  return tdb.db
    .select({ n: sql<number>`count(*)` })
    .from(guestFeedback)
    .where(
      tdb.scope(
        guestFeedback.tenantId,
        inOutlets(branchIds),
        eq(guestFeedback.kind, 'complaint'),
        ne(guestFeedback.status, 'resolved'),
      ),
    )
    .get();
}
