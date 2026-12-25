// tenant-scope: platform — Super Admin views across all tenants.
import type { TenantStatus } from '@dinegrid/shared';
import { and, asc, count, desc, eq, inArray, lt, ne, sql, type SQL } from 'drizzle-orm';
import type { Database } from '../../db/client';
import {
  authSessions,
  bills,
  branches,
  memberships,
  orders,
  subscriptionPlans,
  subscriptions,
  tenants,
  users,
} from '../../db/schema';

export type TenantListFilter = {
  status?: TenantStatus;
  /** Already-escaped LIKE pattern, e.g. `%spice%`. */
  likePattern?: string;
  cursor?: string;
  limit: number;
};

/** Newest first; one extra row tells whether another page exists. */
export function listTenants(db: Database, filter: TenantListFilter) {
  const conditions: SQL[] = [];
  if (filter.status) conditions.push(eq(tenants.status, filter.status));
  if (filter.cursor) conditions.push(lt(tenants.id, filter.cursor));
  if (filter.likePattern) {
    const p = filter.likePattern;
    conditions.push(sql`(${tenants.name} LIKE ${p} ESCAPE '\\' OR ${tenants.slug} LIKE ${p} ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM ${memberships} JOIN ${users} ON ${users.id} = ${memberships.userId}
                 WHERE ${memberships.tenantId} = ${tenants.id} AND ${memberships.role} = 'owner'
                   AND ${users.email} LIKE ${p} ESCAPE '\\'))`);
  }
  return db
    .select()
    .from(tenants)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(tenants.id))
    .limit(filter.limit + 1)
    .all();
}

export function findTenant(db: Database, id: string) {
  return db.select().from(tenants).where(eq(tenants.id, id)).get();
}

/** The first owner of each tenant: tenantId → { name, email, phone }. */
type Owner = { name: string; email: string; phone: string | null };

export async function ownersOf(db: Database, tenantIds: string[]) {
  if (tenantIds.length === 0) return new Map<string, Owner>();
  const rows = await db
    .select({
      tenantId: memberships.tenantId,
      name: users.displayName,
      email: users.email,
      phone: users.phoneE164,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(inArray(memberships.tenantId, tenantIds), eq(memberships.role, 'owner')))
    .orderBy(asc(memberships.createdAt), asc(memberships.id))
    .all();
  const owners = new Map<string, Owner>();
  for (const r of rows) if (!owners.has(r.tenantId)) owners.set(r.tenantId, r);
  return owners;
}

export async function tenantCounts(db: Database, tenantId: string) {
  const [members, outlets] = await Promise.all([
    db
      .select({ n: count() })
      .from(memberships)
      .where(and(eq(memberships.tenantId, tenantId), eq(memberships.status, 'active')))
      .get(),
    db
      .select({ n: count() })
      .from(branches)
      .where(and(eq(branches.tenantId, tenantId), ne(branches.status, 'archived')))
      .get(),
  ]);
  return { memberCount: members?.n ?? 0, branchCount: outlets?.n ?? 0 };
}

/** Every outlet of a tenant, for the Super Admin's page. */
export function outletsOf(db: Database, tenantId: string) {
  return db
    .select({
      id: branches.id,
      name: branches.name,
      code: branches.code,
      city: branches.city,
      status: branches.status,
      deletionStartedAt: branches.deletionStartedAt,
    })
    .from(branches)
    .where(eq(branches.tenantId, tenantId))
    .orderBy(asc(branches.name), asc(branches.id))
    .all();
}

/** Moves a tenant to `to` only if it is still in `from` (guards concurrent changes). */
export function setTenantStatus(
  db: Database,
  id: string,
  from: TenantStatus,
  to: TenantStatus,
  now: number,
) {
  return db
    .update(tenants)
    .set({ status: to, updatedAt: now })
    .where(and(eq(tenants.id, id), eq(tenants.status, from)));
}

/**
 * SQL condition for the audit insert that follows `setTenantStatus` in the same batch:
 * the update changed exactly one row (`changes()` reports the previous statement) and left
 * the tenant in `status`. So a lost race writes no audit entry.
 */
export function tenantChangedTo(id: string, status: TenantStatus, now: number): SQL {
  return sql`changes() = 1 AND EXISTS (SELECT 1 FROM ${tenants} WHERE ${tenants.id} = ${id}
    AND ${tenants.status} = ${status} AND ${tenants.updatedAt} = ${now})`;
}

const IST_OFFSET_MS = 19_800_000;
const DAY_MS = 86_400_000;
const indiaDay = (column: SQL | typeof orders.placedAt) =>
  sql<number>`CAST((${column} + ${IST_OFFSET_MS}) / ${DAY_MS} AS INTEGER)`;

/** Restaurants by status. */
export function tenantsByStatus(db: Database) {
  return db
    .select({ status: tenants.status, count: sql<number>`count(*)` })
    .from(tenants)
    .groupBy(tenants.status)
    .all();
}

/** Every restaurant's subscription with its plan's name, to count what each means today. */
export function allSubscriptions(db: Database) {
  return db
    .select({
      status: subscriptions.status,
      trialEndsAt: subscriptions.trialEndsAt,
      currentPeriodEnd: subscriptions.currentPeriodEnd,
      plan: subscriptionPlans.name,
      tenantStatus: tenants.status,
    })
    .from(subscriptions)
    .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
    .innerJoin(tenants, eq(tenants.id, subscriptions.tenantId))
    .all();
}

/** Orders per India day across every restaurant (turned-down orders left out). */
export function platformOrdersPerDay(db: Database, since: number) {
  const day = indiaDay(orders.placedAt);
  return db
    .select({ day, count: sql<number>`count(*)` })
    .from(orders)
    .where(and(sql`${orders.placedAt} >= ${since}`, ne(orders.status, 'rejected')))
    .groupBy(day)
    .all();
}

/** Bills per India day across every restaurant, less credit notes. */
export function platformSalesPerDay(db: Database, since: number) {
  const day = indiaDay(sql`${bills.issuedAt}`);
  return db
    .select({ day, salesMinor: sql<number>`sum(${bills.totalMinor} - ${bills.creditedMinor})` })
    .from(bills)
    .where(sql`${bills.issuedAt} >= ${since}`)
    .groupBy(day)
    .all();
}

/** Restaurants registered per India day. */
export function registrationsPerDay(db: Database, since: number) {
  const day = indiaDay(sql`${tenants.createdAt}`);
  return db
    .select({ day, count: sql<number>`count(*)` })
    .from(tenants)
    .where(sql`${tenants.createdAt} >= ${since}`)
    .groupBy(day)
    .all();
}

/** Restaurants with at least one order since `since`. */
export async function tenantsWithOrdersSince(db: Database, since: number) {
  const row = await db
    .select({ count: sql<number>`count(DISTINCT ${orders.tenantId})` })
    .from(orders)
    .where(and(sql`${orders.placedAt} >= ${since}`, ne(orders.status, 'rejected')))
    .get();
  return row?.count ?? 0;
}

/** The restaurants with the highest sales since `since`, with their order counts. */
export function topTenantsBySales(db: Database, since: number, limit: number) {
  const salesMinor = sql<number>`sum(${bills.totalMinor} - ${bills.creditedMinor})`;
  return db
    .select({
      tenantId: bills.tenantId,
      name: tenants.name,
      salesMinor,
      orders: sql<number>`(SELECT count(*) FROM ${orders} WHERE ${orders.tenantId} = ${bills.tenantId}
        AND ${orders.placedAt} >= ${since} AND ${orders.status} <> 'rejected')`,
    })
    .from(bills)
    .innerJoin(tenants, eq(tenants.id, bills.tenantId))
    .where(sql`${bills.issuedAt} >= ${since}`)
    .groupBy(bills.tenantId)
    .orderBy(sql`${salesMinor} DESC`)
    .limit(limit)
    .all();
}

/** The latest sign-in of anyone who belongs to the restaurant. */
export async function lastSignInAt(db: Database, tenantId: string) {
  const row = await db
    .select({ at: sql<number | null>`max(${authSessions.createdAt})` })
    .from(authSessions)
    .innerJoin(memberships, eq(memberships.userId, authSessions.userId))
    .where(eq(memberships.tenantId, tenantId))
    .get();
  return row?.at ?? null;
}

/** A member of the restaurant, with their account, for a password reset link. */
export function memberAccount(db: Database, tenantId: string, userId: string) {
  return db
    .select({
      id: users.id,
      displayName: users.displayName,
      email: users.email,
      platformRole: users.platformRole,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId)))
    .get();
}

/** The restaurant's team with their accounts, owners first. */
export function membersOf(db: Database, tenantId: string) {
  return db
    .select({
      userId: users.id,
      displayName: users.displayName,
      email: users.email,
      role: memberships.role,
      status: memberships.status,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.tenantId, tenantId))
    .orderBy(sql`${memberships.role} <> 'owner'`, asc(users.displayName))
    .all();
}
