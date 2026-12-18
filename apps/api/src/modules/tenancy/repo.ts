// tenant-scope: user — looks memberships up by the signed-in user across their tenants.
import { and, eq } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { membershipBranches, memberships, tenantProfiles, tenants } from '../../db/schema';

const membershipWithTenant = {
  membershipId: memberships.id,
  membershipStatus: memberships.status,
  role: memberships.role,
  allBranches: memberships.allBranches,
  tenantId: tenants.id,
  tenantSlug: tenants.slug,
  tenantName: tenants.name,
  tenantStatus: tenants.status,
  logoMediaId: tenantProfiles.logoMediaId,
};

/** Every membership of a user (any status), with its tenant, oldest first. */
export function listUserMemberships(db: Database, userId: string) {
  return db
    .select(membershipWithTenant)
    .from(memberships)
    .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
    .leftJoin(tenantProfiles, eq(tenantProfiles.tenantId, tenants.id))
    .where(eq(memberships.userId, userId))
    .orderBy(memberships.createdAt, memberships.id)
    .all();
}

/** The user's membership in one tenant, with the tenant, or undefined. */
export function findUserMembership(db: Database, userId: string, tenantId: string) {
  return db
    .select(membershipWithTenant)
    .from(memberships)
    .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
    .leftJoin(tenantProfiles, eq(tenantProfiles.tenantId, tenants.id))
    .where(and(eq(memberships.userId, userId), eq(memberships.tenantId, tenantId)))
    .get();
}

export type MembershipWithTenant = Awaited<ReturnType<typeof findUserMembership>> & {};

/** Branch ids of one membership (for branch-limited members). */
export async function membershipBranchIds(db: Database, tenantId: string, membershipId: string) {
  const rows = await db
    .select({ branchId: membershipBranches.branchId })
    .from(membershipBranches)
    .where(
      and(
        eq(membershipBranches.tenantId, tenantId),
        eq(membershipBranches.membershipId, membershipId),
      ),
    )
    .all();
  return rows.map((r) => r.branchId);
}
