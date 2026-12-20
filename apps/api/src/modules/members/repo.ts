import { and, asc, eq, inArray, or } from 'drizzle-orm';
import {
  branches,
  invitations,
  membershipBranches,
  memberships,
  users,
  type Invitation,
  type Membership,
  type MembershipBranch,
  type NewInvitation,
  type NewMembership,
} from '../../db/schema';
import type { TenantDb } from '../../db/tenant';

const memberColumns = {
  membershipId: memberships.id,
  userId: memberships.userId,
  role: memberships.role,
  allBranches: memberships.allBranches,
  status: memberships.status,
  createdAt: memberships.createdAt,
  email: users.email,
  displayName: users.displayName,
};

export function listMembers(tdb: TenantDb) {
  return tdb.db
    .select(memberColumns)
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(tdb.scope(memberships.tenantId))
    .orderBy(asc(memberships.createdAt), asc(memberships.id))
    .all();
}

export function findMember(tdb: TenantDb, membershipId: string) {
  return tdb.db
    .select(memberColumns)
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(tdb.scope(memberships.tenantId, eq(memberships.id, membershipId)))
    .get();
}

export function findMemberByEmail(tdb: TenantDb, email: string) {
  return tdb.db
    .select(memberColumns)
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(tdb.scope(memberships.tenantId, eq(users.email, email)))
    .get();
}

export function findMemberByUser(tdb: TenantDb, userId: string) {
  return tdb.db
    .select({ id: memberships.id })
    .from(memberships)
    .where(tdb.scope(memberships.tenantId, eq(memberships.userId, userId)))
    .get();
}

/** membershipId → branch ids, for the given memberships (all of the tenant's when omitted). */
export async function branchIdsByMembership(tdb: TenantDb, membershipIds?: readonly string[]) {
  const rows = await tdb.db
    .select({
      membershipId: membershipBranches.membershipId,
      branchId: membershipBranches.branchId,
    })
    .from(membershipBranches)
    .where(
      tdb.scope(
        membershipBranches.tenantId,
        membershipIds ? inArray(membershipBranches.membershipId, [...membershipIds]) : undefined,
      ),
    )
    .all();
  const map = new Map<string, string[]>();
  for (const { membershipId, branchId } of rows) {
    map.set(membershipId, [...(map.get(membershipId) ?? []), branchId]);
  }
  return map;
}

/** Which of `ids` are active branches of this tenant. */
export async function activeBranchIds(tdb: TenantDb, ids: readonly string[]) {
  if (ids.length === 0) return [];
  const rows = await tdb.db
    .select({ id: branches.id })
    .from(branches)
    .where(
      tdb.scope(branches.tenantId, eq(branches.status, 'active'), inArray(branches.id, [...ids])),
    )
    .all();
  return rows.map((r) => r.id);
}

export function insertMembership(tdb: TenantDb, row: Omit<NewMembership, 'tenantId'>) {
  return tdb.db.insert(memberships).values(tdb.row<NewMembership>(row));
}

export function updateMembership(
  tdb: TenantDb,
  membershipId: string,
  patch: Partial<Pick<Membership, 'role' | 'allBranches' | 'status' | 'updatedAt'>>,
) {
  return tdb.db
    .update(memberships)
    .set(patch)
    .where(tdb.scope(memberships.tenantId, eq(memberships.id, membershipId)));
}

export function deleteMembershipBranches(tdb: TenantDb, membershipId: string) {
  return tdb.db
    .delete(membershipBranches)
    .where(
      tdb.scope(membershipBranches.tenantId, eq(membershipBranches.membershipId, membershipId)),
    );
}

export function insertMembershipBranches(
  tdb: TenantDb,
  membershipId: string,
  branchIds: readonly string[],
  now: number,
) {
  return tdb.db
    .insert(membershipBranches)
    .values(
      branchIds.map((branchId) =>
        tdb.row<MembershipBranch>({ membershipId, branchId, createdAt: now }),
      ),
    );
}

export function insertInvitation(tdb: TenantDb, row: Omit<NewInvitation, 'tenantId'>) {
  return tdb.db.insert(invitations).values(tdb.row<NewInvitation>(row));
}

export function listInvitations(tdb: TenantDb, status: Invitation['status']) {
  return tdb.db
    .select()
    .from(invitations)
    .where(tdb.scope(invitations.tenantId, eq(invitations.status, status)))
    .orderBy(asc(invitations.createdAt), asc(invitations.id))
    .all();
}

export function findInvitation(tdb: TenantDb, id: string) {
  return tdb.db
    .select()
    .from(invitations)
    .where(tdb.scope(invitations.tenantId, eq(invitations.id, id)))
    .get();
}

/** Revokes the open invitation for `email`, if any (a new one replaces it). */
/** Ends the open invitations for the same person (same mobile number or email). */
export function revokePendingInvitation(
  tdb: TenantDb,
  person: { phoneE164: string; email: string | null },
  now: number,
) {
  const samePerson = person.email
    ? or(eq(invitations.phoneE164, person.phoneE164), eq(invitations.email, person.email))
    : eq(invitations.phoneE164, person.phoneE164);
  return tdb.db
    .update(invitations)
    .set({ status: 'revoked', revokedAt: now, updatedAt: now })
    .where(tdb.scope(invitations.tenantId, samePerson, eq(invitations.status, 'pending')));
}

export function revokeInvitation(tdb: TenantDb, id: string, now: number) {
  return tdb.db
    .update(invitations)
    .set({ status: 'revoked', revokedAt: now, updatedAt: now })
    .where(
      tdb.scope(invitations.tenantId, eq(invitations.id, id), eq(invitations.status, 'pending')),
    );
}

/** Marks a pending invitation accepted (no-op if it is no longer pending). */
export function markInvitationAccepted(tdb: TenantDb, id: string, userId: string, now: number) {
  return tdb.db
    .update(invitations)
    .set({ status: 'accepted', acceptedAt: now, acceptedByUserId: userId, updatedAt: now })
    .where(
      tdb.scope(
        invitations.tenantId,
        and(eq(invitations.id, id), eq(invitations.status, 'pending')),
      ),
    );
}
