import {
  canAssign,
  daysIn,
  istDayKey,
  istDayStart,
  shiftWorked,
  type AddShiftInput,
  type CorrectShiftInput,
  type MyShiftDto,
  type ReportQuery,
  type ShiftDto,
} from '@dinegrid/shared';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch } from '../../db/client';
import type { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import { DAY_MS } from '../../lib/time';
import { authorize, can } from '../../middleware/permissions';
import { auditEntry, type AuditActor } from '../audit/service';
import { findBranch } from '../branches/repo';
import { branchIdsByMembership, findMember } from '../members/repo';
import { reportScope } from '../reports/scope';
import { requireFeature, requireUsable } from '../subscriptions/service';
import * as repo from './repo';

/** Attendance (D-243). Duty starts and ends shifts by itself; see the staff module. */

const SHIFTS_SHOWN = 500;

// ---------------------------------------------------------------- own shift

export async function myShift(tdb: TenantDb, ctx: TenantContext, now: number): Promise<MyShiftDto> {
  await requireFeature(tdb, now, 'advanced_reports');
  const since = istDayStart(istDayKey(now - 6 * DAY_MS));
  const rows = await repo.ownShifts(tdb, ctx.membership.id, since);
  const open = rows.find((r) => r.endedAt === null);
  return {
    open: open
      ? {
          branchId: open.branchId,
          branchName: open.branchName,
          startedAt: open.startedAt,
          viaDuty: open.viaDuty === 1,
        }
      : null,
    weekMs: rows
      .filter((r) => r.startedAt >= since)
      .reduce((sum, r) => sum + shiftWorked(r.startedAt, r.endedAt, now).workedMs, 0),
  };
}

export async function startMyShift(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  now: number,
) {
  await requireFeature(tdb, now, 'advanced_reports');
  authorize(ctx, 'branch.view', { branchId });
  await requireUsable(tdb, now);
  const branch = await findBranch(tdb, branchId);
  if (!branch) throw errors.notFound('Branch');
  if (branch.status !== 'active') throw errors.conflict('This outlet is archived');
  await repo.startShift(tdb, { membershipId: ctx.membership.id, branchId, viaDuty: false }, now);
  return myShift(tdb, ctx, now);
}

export async function endMyShift(tdb: TenantDb, ctx: TenantContext, now: number) {
  await requireFeature(tdb, now, 'advanced_reports');
  const { open } = await myShift(tdb, ctx, now);
  // Off duty also hands their tables over, so the shift ends there and not here.
  if (open?.viaDuty && (await repo.onDutyAnywhere(tdb, ctx.membership.id))) {
    throw errors.conflict('You are on duty. Go off duty on My tables to end your shift.');
  }
  await repo.endShift(tdb, ctx.membership.id, now);
  return myShift(tdb, ctx, now);
}

// ---------------------------------------------------------------- everyone's shifts

/** Who may type in times: those who manage the person; an owner, also their own. */
function mayEdit(
  ctx: TenantContext,
  target: { membershipId: string; role: ShiftDto['role']; allBranches: boolean },
  branchId: string,
  branchIds: string[],
): boolean {
  if (!can(ctx, 'staff.manage', { branchId })) return false;
  if (target.membershipId === ctx.membership.id) return ctx.membership.role === 'owner';
  return canAssign(ctx.membership, { ...target, branchIds });
}

function toDto(ctx: TenantContext, r: repo.ShiftRow, branchIds: string[], now: number): ShiftDto {
  const { allBranches, viaDuty, corrected, ...rest } = r;
  return {
    ...rest,
    viaDuty: viaDuty === 1,
    corrected: corrected === 1,
    ...shiftWorked(r.startedAt, r.endedAt, now),
    editable: mayEdit(ctx, { ...r, allBranches: allBranches === 1 }, r.branchId, branchIds),
  };
}

export async function listShifts(
  tdb: TenantDb,
  ctx: TenantContext,
  query: ReportQuery & { membershipId?: string | undefined },
  now: number,
) {
  const scope = await reportScope(tdb, ctx, query, 'report.staff.view', now);
  const [rows, covers] = await Promise.all([
    repo.listShifts(
      tdb,
      { ...scope.period, ...(query.membershipId ? { membershipId: query.membershipId } : {}) },
      SHIFTS_SHOWN + 1,
    ),
    branchIdsByMembership(tdb),
  ]);
  return {
    shifts: rows
      .slice(0, SHIFTS_SHOWN)
      .map((r) => toDto(ctx, r, covers.get(r.membershipId) ?? [], now)),
    more: rows.length > SHIFTS_SHOWN,
    days: daysIn(scope.from, scope.to),
  };
}

async function oneShift(tdb: TenantDb, ctx: TenantContext, id: string, now: number) {
  const row = isUuid(id) ? await repo.findShift(tdb, id) : undefined;
  if (!row || !can(ctx, 'report.staff.view', { branchId: row.branchId })) {
    throw errors.notFound('Shift');
  }
  const covers = await branchIdsByMembership(tdb, [row.membershipId]);
  return toDto(ctx, row, covers.get(row.membershipId) ?? [], now);
}

const NOT_YOURS = 'You cannot change this person’s shifts';

function pastTimes(input: { endedAt: number }, now: number) {
  if (input.endedAt > now) {
    throw errors.validation([{ path: 'endedAt', message: 'Must not be in the future' }]);
  }
}

const overlaps = () =>
  errors.conflict('They already have a shift in that time. Correct that one instead.');

export async function addShift(
  tdb: TenantDb,
  ctx: TenantContext,
  input: AddShiftInput,
  now: number,
  actor: AuditActor,
) {
  await requireFeature(tdb, now, 'advanced_reports');
  authorize(ctx, 'staff.manage', { branchId: input.branchId });
  const [member, covers, branch] = await Promise.all([
    findMember(tdb, input.membershipId),
    branchIdsByMembership(tdb, [input.membershipId]),
    findBranch(tdb, input.branchId),
  ]);
  if (!branch) throw errors.notFound('Branch');
  const branchIds = covers.get(input.membershipId) ?? [];
  if (!member || !(member.allBranches || branchIds.includes(input.branchId))) {
    throw errors.validation([
      { path: 'membershipId', message: 'Choose someone who works in this outlet' },
    ]);
  }
  if (!mayEdit(ctx, member, input.branchId, branchIds)) throw errors.forbidden(NOT_YOURS);
  pastTimes(input, now);
  await requireUsable(tdb, now);
  const id = newId();
  try {
    await runBatch(tdb.db, [
      batchAssertion(tdb.db, 'shift_free', repo.freeBetween(tdb, input)),
      repo.insertShift(tdb, { id, ...input, viaDuty: false, correctedByUserId: actor.userId }),
      shiftAudit(tdb, actor, 'shift.added', input.membershipId, input, now),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) throw overlaps();
    throw error;
  }
  return oneShift(tdb, ctx, id, now);
}

/** Sets the right times; also how a shift somebody forgot to end is ended. */
export async function correctShift(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  { version, ...times }: CorrectShiftInput,
  now: number,
  actor: AuditActor,
) {
  await requireFeature(tdb, now, 'advanced_reports');
  const before = await oneShift(tdb, ctx, id, now);
  if (!before.editable) throw errors.forbidden(NOT_YOURS);
  pastTimes(times, now);
  await requireUsable(tdb, now);
  // Still on duty: ending the shift here would leave them being given tables.
  if (
    before.endedAt === null &&
    before.viaDuty &&
    (await repo.onDutyAnywhere(tdb, before.membershipId))
  ) {
    throw errors.conflict(`${before.name} is still on duty. Put them off duty first.`);
  }
  try {
    await runBatch(tdb.db, [
      batchAssertion(tdb.db, 'shift_unchanged', repo.shiftUnchanged(tdb, id, version)),
      repo.setShiftTimes(tdb, id, { ...times, correctedByUserId: actor.userId }),
      batchAssertion(
        tdb.db,
        'shift_free',
        repo.freeBetween(tdb, { membershipId: before.membershipId, ...times, except: id }),
      ),
      shiftAudit(tdb, actor, 'shift.corrected', before.membershipId, times, now, before),
    ]);
  } catch (error) {
    if (!isBatchAssertionFailure(error)) throw error;
    const after = await oneShift(tdb, ctx, id, now);
    throw after.version === version
      ? overlaps()
      : errors.conflict('Someone else changed this shift. Check it and save again.');
  }
  return oneShift(tdb, ctx, id, now);
}

function shiftAudit(
  tdb: TenantDb,
  actor: AuditActor,
  action: 'shift.added' | 'shift.corrected',
  membershipId: string,
  times: { startedAt: number; endedAt: number },
  now: number,
  before?: ShiftDto,
) {
  const { startedAt, endedAt } = times;
  return auditEntry(
    tdb.db,
    actor,
    {
      tenantId: tdb.tenantId,
      action,
      entityType: 'membership',
      entityId: membershipId,
      data: {
        startedAt,
        endedAt,
        ...(before ? { wasStartedAt: before.startedAt, wasEndedAt: before.endedAt } : {}),
      },
    },
    now,
  );
}
