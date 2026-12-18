import type { MembershipSummary } from '@dinegrid/shared';
import type { Database } from '../../db/client';
import type { AuthContext } from '../../env';
import { errors } from '../../lib/errors';
import { setActiveTenant } from '../auth/repo';
import { mediaUrl } from '../profile/service';
import * as repo from './repo';

/**
 * A membership counts when it is active and its tenant has not closed. Pending and
 * suspended tenants still count: their owners must be able to sign in and see why.
 */
export function isUsable(m: repo.MembershipWithTenant): boolean {
  return m.membershipStatus === 'active' && m.tenantStatus !== 'closed';
}

export function toSummary(m: repo.MembershipWithTenant): MembershipSummary {
  return {
    membershipId: m.membershipId,
    tenantId: m.tenantId,
    tenantSlug: m.tenantSlug,
    tenantName: m.tenantName,
    tenantStatus: m.tenantStatus,
    role: m.role,
    allBranches: m.allBranches,
    logoUrl: m.logoMediaId ? mediaUrl(m.logoMediaId) : null,
  };
}

/** The restaurants a user can work in. */
export async function usableMemberships(db: Database, userId: string) {
  return (await repo.listUserMemberships(db, userId)).filter(isUsable);
}

/**
 * The tenant a new session starts in: the user's only usable membership, or none when they
 * have several (they pick one) or none (e.g. a Super Admin).
 */
export async function defaultTenantId(db: Database, userId: string): Promise<string | null> {
  const usable = await usableMemberships(db, userId);
  return usable.length === 1 ? (usable[0]?.tenantId ?? null) : null;
}

/**
 * Points the session at another tenant. The id comes from the browser, so it is only
 * accepted when the user holds a usable membership there; otherwise 404, which does not
 * reveal whether that tenant exists.
 */
export async function switchTenant(db: Database, auth: AuthContext, tenantId: string) {
  const membership = await repo.findUserMembership(db, auth.user.id, tenantId);
  if (!membership || !isUsable(membership)) throw errors.notFound('Restaurant');
  await setActiveTenant(db, auth.session.id, tenantId);
  return toSummary(membership);
}
