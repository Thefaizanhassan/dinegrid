import { roleHasPermission, type Permission } from '@dinegrid/shared';
import { createMiddleware } from 'hono/factory';
import type { AppEnv, TenantContext } from '../env';
import { errors } from '../lib/errors';
import { requireTenant } from './tenant';

/** Whether the member's role grants `permission` (docs/architecture.md §8.3). */
export function can(ctx: TenantContext, permission: Permission): boolean {
  return roleHasPermission(ctx.membership.role, permission);
}

/**
 * The one permission check used everywhere. Throws 403 when the member's role lacks the
 * permission. Branch scope is added in Task 1.8.
 */
export function authorize(ctx: TenantContext, permission: Permission): void {
  if (!can(ctx, permission)) throw errors.forbidden();
}

/** Route middleware form of `authorize`. Must follow `tenantContext()`. */
export function requirePermission(permission: Permission) {
  return createMiddleware<AppEnv>(async (c, next) => {
    authorize(requireTenant(c), permission);
    await next();
  });
}
