import {
  DEFAULT_AUTO_ASSIGN_WAITERS,
  DEFAULT_ORDER_CONFIRMATION,
  DEFAULT_STAFF_ALERTS,
  type BranchSettingsDto,
  type UpdateBranchSettingsInput,
} from '@dinegrid/shared';
import { runBatch } from '../../db/client';
import type { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { errors } from '../../lib/errors';
import { can } from '../../middleware/permissions';
import { auditEntry, type AuditActor } from '../audit/service';
import { requireUsable } from '../subscriptions/service';
import * as repo from './repo';
import { getBranch } from './service';

/**
 * Settings of one outlet (Task 3.2). Anyone who can see the outlet can read them (screens
 * behave by them); `branch.settings.manage` in that outlet changes them: the owner, the
 * restaurant manager and the outlet's branch managers.
 */

/** Out of scope answers 404, like every outlet route (D-055). */
function authorizeIn(ctx: TenantContext, branchId: string, manage: boolean) {
  if (!can(ctx, 'branch.view', { branchId })) throw errors.notFound('Branch');
  if (manage && !can(ctx, 'branch.settings.manage', { branchId })) throw errors.forbidden();
}

export async function settingsOf(tdb: TenantDb, branchId: string): Promise<BranchSettingsDto> {
  const row = await repo.findSettings(tdb, branchId);
  return row
    ? {
        branchId,
        orderConfirmation: row.settings.orderConfirmation,
        autoAssignWaiters: row.settings.autoAssignWaiters,
        staffAlerts: row.settings.staffAlerts,
        upiQrOnBills: row.settings.upiQrOnBills,
        updatedAt: row.settings.updatedAt,
        updatedBy: { userId: row.settings.updatedByUserId, displayName: row.updatedByName },
      }
    : {
        branchId,
        orderConfirmation: DEFAULT_ORDER_CONFIRMATION,
        autoAssignWaiters: DEFAULT_AUTO_ASSIGN_WAITERS,
        staffAlerts: DEFAULT_STAFF_ALERTS,
        upiQrOnBills: true,
        updatedAt: null,
        updatedBy: null,
      };
}

export async function getSettings(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
): Promise<BranchSettingsDto> {
  authorizeIn(ctx, branchId, false);
  await getBranch(tdb, branchId);
  return settingsOf(tdb, branchId);
}

/**
 * Changes an outlet's settings. Idempotent: saving the value already in force changes
 * nothing and writes no audit entry. Orders already waiting keep waiting when automatic
 * confirmation is turned on; the setting applies to orders placed from then on.
 */
export async function updateSettings(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  input: UpdateBranchSettingsInput,
  now: number,
  actor: AuditActor,
): Promise<BranchSettingsDto> {
  authorizeIn(ctx, branchId, true);
  const branch = await getBranch(tdb, branchId);
  if (branch.status !== 'active') throw errors.conflict('Restore the outlet first');
  await requireUsable(tdb, now);
  const userId = actor.userId;
  if (!userId) throw errors.forbidden();
  const current = await settingsOf(tdb, branchId);
  const next = {
    orderConfirmation: input.orderConfirmation ?? current.orderConfirmation,
    autoAssignWaiters: input.autoAssignWaiters ?? current.autoAssignWaiters,
    staffAlerts: input.staffAlerts ?? current.staffAlerts,
    upiQrOnBills: input.upiQrOnBills ?? current.upiQrOnBills,
  };
  const changes: Record<string, { from: string | boolean; to: string | boolean }> = {};
  for (const key of Object.keys(next) as (keyof typeof next)[]) {
    if (next[key] !== current[key]) changes[key] = { from: current[key], to: next[key] };
  }
  if (Object.keys(changes).length === 0) return current;
  await runBatch(tdb.db, [
    repo.saveSettings(tdb, branchId, { ...next, updatedAt: now, updatedByUserId: userId }),
    auditEntry(
      tdb.db,
      actor,
      {
        tenantId: tdb.tenantId,
        action: 'branch.settings_updated',
        entityType: 'branch',
        entityId: branchId,
        data: { changes },
      },
      now,
    ),
  ]);
  return settingsOf(tdb, branchId);
}
