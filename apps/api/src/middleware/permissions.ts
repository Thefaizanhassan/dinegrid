import { roleHasPermission, type Permission } from '@dinegrid/shared';
import { createMiddleware } from 'hono/factory';
import type { AppEnv, TenantContext } from '../env';
import { errors } from '../lib/errors';
import { requireTenant } from './tenant';

/** Whether the member works in `branchId` (every branch for tenant-wide members). */
export function inBranchScope(ctx: TenantContext, branchId: string): boolean {
  return ctx.membership.allBranches || ctx.membership.branchIds.includes(branchId);
}

/**
 * Whether the member's role grants `permission` (docs/architecture.md §8.3), and, when a
 * branch is given, whether that branch is in the member's scope.
 */
export function can(
  ctx: TenantContext,
  permission: Permission,
  scope: { branchId?: string } = {},
): boolean {
  if (!roleHasPermission(ctx.membership.role, permission)) return false;
  return scope.branchId === undefined || inBranchScope(ctx, scope.branchId);
}

/**
 * The one permission check used everywhere. Throws 403 when the role lacks the permission.
 * A branch outside the member's scope answers 404 (decision D-023): to them it does not
 * exist.
 */
export function authorize(
  ctx: TenantContext,
  permission: Permission,
  scope: { branchId?: string } = {},
): void {
  if (!roleHasPermission(ctx.membership.role, permission)) throw errors.forbidden();
  if (scope.branchId !== undefined && !inBranchScope(ctx, scope.branchId)) {
    throw errors.notFound('Branch');
  }
}

/** Route middleware form of `authorize`. Must follow `tenantContext()`. */
export function requirePermission(permission: Permission) {
  return createMiddleware<AppEnv>(async (c, next) => {
    authorize(requireTenant(c), permission);
    await next();
  });
}
