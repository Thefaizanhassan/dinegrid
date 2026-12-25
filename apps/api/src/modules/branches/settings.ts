import {
  DEFAULT_AUTO_ASSIGN_WAITERS,
  checkOrderArea,
  DEFAULT_ORDER_CONFIRMATION,
  DEFAULT_ORDER_RADIUS_M,
  DEFAULT_STAFF_ALERTS,
  type BranchSettingsDto,
  type GeoPoint,
  type GuestLocation,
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

const pointOf = (latitudeE6: number | null, longitudeE6: number | null): GeoPoint | null =>
  latitudeE6 === null || longitudeE6 === null
    ? null
    : { latitude: latitudeE6 / 1e6, longitude: longitudeE6 / 1e6 };

const pointText = (p: GeoPoint | null) => (p ? `${p.latitude}, ${p.longitude}` : null);

/**
 * Refuses a guest's phone that is not at the outlet, where the outlet asks for that (D-249).
 * The outlet comes from the QR code or the guest's sitting, never from the request. The
 * position is compared here and goes nowhere else; the answer does not say how far it was.
 */
export async function requireInOrderArea(
  tdb: TenantDb,
  branchId: string,
  guest: GuestLocation | undefined,
): Promise<void> {
  const { locationOrdering, location, orderRadiusM } = await settingsOf(tdb, branchId);
  if (!locationOrdering || !location) return;
  if (!guest) throw errors.locationRequired();
  const result = checkOrderArea(location, orderRadiusM, guest);
  if (result !== 'inside') throw errors.outsideOrderArea(result);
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
        locationOrdering: row.settings.locationOrdering,
        location: pointOf(row.settings.latitudeE6, row.settings.longitudeE6),
        orderRadiusM: row.settings.orderRadiusM,
        updatedAt: row.settings.updatedAt,
        updatedBy: { userId: row.settings.updatedByUserId, displayName: row.updatedByName },
      }
    : {
        branchId,
        orderConfirmation: DEFAULT_ORDER_CONFIRMATION,
        autoAssignWaiters: DEFAULT_AUTO_ASSIGN_WAITERS,
        staffAlerts: DEFAULT_STAFF_ALERTS,
        upiQrOnBills: true,
        locationOrdering: false,
        location: null,
        orderRadiusM: DEFAULT_ORDER_RADIUS_M,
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
    locationOrdering: input.locationOrdering ?? current.locationOrdering,
    orderRadiusM: input.orderRadiusM ?? current.orderRadiusM,
  };
  const location = input.location ?? current.location;
  if (next.locationOrdering && !location) {
    throw errors.validation([
      { path: 'location', message: 'Set where the outlet is before turning this on' },
    ]);
  }
  type Value = string | number | boolean | null;
  const changes: Record<string, { from: Value; to: Value }> = {};
  for (const key of Object.keys(next) as (keyof typeof next)[]) {
    if (next[key] !== current[key]) changes[key] = { from: current[key], to: next[key] };
  }
  const before = pointText(current.location);
  if (pointText(location) !== before) changes.location = { from: before, to: pointText(location) };
  if (Object.keys(changes).length === 0) return current;
  await runBatch(tdb.db, [
    repo.saveSettings(tdb, branchId, {
      ...next,
      latitudeE6: location ? Math.round(location.latitude * 1e6) : null,
      longitudeE6: location ? Math.round(location.longitude * 1e6) : null,
      updatedAt: now,
      updatedByUserId: userId,
    }),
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
