// tenant-scope: platform — Super Admin views across all tenants.
import type { TenantStatus } from '@dinegrid/shared';
import { and, asc, count, desc, eq, inArray, lt, ne, sql, type SQL } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { branches, memberships, tenants, users } from '../../db/schema';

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

/** The first owner of each tenant: tenantId → { name, email }. */
export async function ownersOf(db: Database, tenantIds: string[]) {
  if (tenantIds.length === 0) return new Map<string, { name: string; email: string }>();
  const rows = await db
    .select({ tenantId: memberships.tenantId, name: users.displayName, email: users.email })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(inArray(memberships.tenantId, tenantIds), eq(memberships.role, 'owner')))
    .orderBy(asc(memberships.createdAt), asc(memberships.id))
    .all();
  const owners = new Map<string, { name: string; email: string }>();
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
