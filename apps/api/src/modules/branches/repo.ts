import { asc, eq, inArray } from 'drizzle-orm';
import { branches, type Branch, type NewBranch } from '../../db/schema';
import type { TenantDb } from '../../db/tenant';

export type BranchFilter = 'active' | 'archived' | 'all';

/** `onlyIds`: restrict to these branches (a branch-limited member's scope). */
export function listBranches(tdb: TenantDb, filter: BranchFilter, onlyIds?: readonly string[]) {
  return tdb.db
    .select()
    .from(branches)
    .where(
      tdb.scope(
        branches.tenantId,
        filter === 'all' ? undefined : eq(branches.status, filter),
        onlyIds ? inArray(branches.id, [...onlyIds]) : undefined,
      ),
    )
    .orderBy(asc(branches.name), asc(branches.id))
    .all();
}

export function findBranch(tdb: TenantDb, id: string) {
  return tdb.db
    .select()
    .from(branches)
    .where(tdb.scope(branches.tenantId, eq(branches.id, id)))
    .get();
}

export function insertBranch(tdb: TenantDb, row: Omit<NewBranch, 'tenantId'>) {
  return tdb.db.insert(branches).values(tdb.row<NewBranch>(row));
}

export function updateBranch(
  tdb: TenantDb,
  id: string,
  patch: Partial<Omit<Branch, 'id' | 'tenantId' | 'createdAt'>>,
) {
  return tdb.db
    .update(branches)
    .set(patch)
    .where(tdb.scope(branches.tenantId, eq(branches.id, id)))
    .returning()
    .get();
}
