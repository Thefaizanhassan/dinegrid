import type { TenantAccessReason, TenantStatus } from '@dinegrid/shared';
import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { createDb } from '../db/client';
import { TenantDb } from '../db/tenant';
import type { AppEnv, TenantContext } from '../env';
import { AppError, errors } from '../lib/errors';
import { setActiveTenant } from '../modules/auth/repo';
import { findUserMembership, membershipBranchIds } from '../modules/tenancy/repo';
import { isUsable } from '../modules/tenancy/service';
import { requireAuth } from './auth';

function denied(reason: TenantAccessReason, message: string) {
  return new AppError('FORBIDDEN', message, { details: { reason } });
}

const STATUS_DENIAL: Partial<Record<TenantStatus, AppError>> = {
  pending: denied('tenant_pending', 'This restaurant is awaiting approval'),
  suspended: denied('tenant_suspended', 'This restaurant is suspended. Contact DineGrid support'),
};

/**
 * Resolves the session's active tenant into `c.var.tenant` (decision D-007).
 *
 * The tenant id comes only from the server-side session; headers, query strings and bodies
 * are never consulted. The user's membership is re-checked on every request, so removing a
 * member or closing a restaurant takes effect immediately.
 *
 * An owner whose email address is not verified yet gets 403 EMAIL_NOT_VERIFIED (D-227);
 * staff who joined by invitation work without verifying (D-245).
 *
 * `allow` lists the tenant statuses that may use the route. Day-to-day routes allow only
 * `active`; a few (e.g. the tenant summary) also allow `pending` and `suspended` so the
 * owner can see why the restaurant is blocked.
 */
export function tenantContext(options: { allow?: readonly TenantStatus[] } = {}) {
  const allow = options.allow ?? ['active'];
  return createMiddleware<AppEnv>(async (c, next) => {
    // Route groups mounted on the same prefix can each declare this middleware; the
    // membership is looked up once per request, and each group's status rule still applies.
    const resolved = c.var.tenant;
    if (resolved) {
      if (!allow.includes(resolved.tenant.status)) {
        throw STATUS_DENIAL[resolved.tenant.status] ?? denied('no_active_tenant', 'Unavailable');
      }
      await next();
      return;
    }
    const auth = requireAuth(c);
    // Until an owner's address is verified only the Account section works (D-227, D-245).
    if (auth.user.mustVerifyEmail) throw errors.emailNotVerified();
    const tenantId = auth.session.activeTenantId;
    if (!tenantId) throw denied('no_active_tenant', 'Choose a restaurant first');

    const db = createDb(c.env.DB);
    const membership = await findUserMembership(db, auth.user.id, tenantId);
    if (!membership || !isUsable(membership)) {
      // Membership removed or restaurant closed since the session chose it.
      await setActiveTenant(db, auth.session.id, null);
      throw denied('no_active_tenant', 'Choose a restaurant first');
    }
    if (!allow.includes(membership.tenantStatus)) {
      throw STATUS_DENIAL[membership.tenantStatus] ?? denied('no_active_tenant', 'Unavailable');
    }

    c.set('tenant', {
      tenant: {
        id: membership.tenantId,
        slug: membership.tenantSlug,
        name: membership.tenantName,
        status: membership.tenantStatus,
      },
      membership: {
        id: membership.membershipId,
        role: membership.role,
        allBranches: membership.allBranches,
        branchIds: membership.allBranches
          ? []
          : await membershipBranchIds(db, membership.tenantId, membership.membershipId),
      },
    });
    await next();
  });
}

/** The verified tenant context. Only valid behind `tenantContext()`. */
export function requireTenant(c: { var: { tenant: TenantContext | undefined } }): TenantContext {
  if (!c.var.tenant) throw new Error('requireTenant() used on a route without tenantContext()');
  return c.var.tenant;
}

/** A TenantDb for the request's verified tenant. */
export function tenantDb(c: Context<AppEnv>): TenantDb {
  return new TenantDb(createDb(c.env.DB), requireTenant(c).tenant.id);
}
