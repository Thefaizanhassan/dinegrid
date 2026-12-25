import { releaseActive } from '../assignments/repo';
import { billingGaps, closeOpen, nothingToBillSql } from '../dining/repo';
import {
  GSTIN_STATE_MISMATCH,
  type BranchDto,
  type CreateBranchInput,
  type UpdateBranchInput,
} from '@dinegrid/shared';
import { runBatch } from '../../db/client';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { isUniqueViolation } from '../../db/errors';
import type { Branch } from '../../db/schema';
import type { TenantDb } from '../../db/tenant';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import { withoutUndefined } from '../../lib/object';
import { auditEntry, changes, type AuditActor } from '../audit/service';
import { branchCapacity, requireUsable, type Capacity } from '../subscriptions/service';
import * as repo from './repo';

const CODE_TAKEN = { path: 'code', message: 'Another branch already uses this code' };

export function toBranchDto(b: Branch): BranchDto {
  return {
    id: b.id,
    name: b.name,
    code: b.code,
    addressLine1: b.addressLine1,
    addressLine2: b.addressLine2,
    city: b.city,
    stateCode: b.stateCode,
    postalCode: b.postalCode,
    phone: b.phoneE164,
    gstin: b.gstin,
    status: b.status,
    archivedAt: b.archivedAt,
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
  };
}

function codeConflict(error: unknown, cap?: Capacity): never {
  if (cap) cap.rethrowLimit(error);
  if (isUniqueViolation(error, 'branches.code')) {
    throw errors.conflict('Branch code already in use', { fields: [CODE_TAKEN] });
  }
  throw error;
}

/** The branch, or 404 (also for another tenant's branch or a malformed id). */
export async function getBranch(tdb: TenantDb, id: string): Promise<Branch> {
  const branch = isUuid(id) ? await repo.findBranch(tdb, id) : undefined;
  if (!branch) throw errors.notFound('Branch');
  return branch;
}

function branchAudit(
  tdb: TenantDb,
  actor: AuditActor,
  action: 'branch.created' | 'branch.updated' | 'branch.archived' | 'branch.restored',
  branchId: string,
  now: number,
  data: Record<string, unknown> = {},
) {
  return auditEntry(
    tdb.db,
    actor,
    { tenantId: tdb.tenantId, action, entityType: 'branch', entityId: branchId, data },
    now,
  );
}

export async function createBranch(
  tdb: TenantDb,
  input: CreateBranchInput,
  now: number,
  actor: AuditActor,
) {
  const cap = await branchCapacity(tdb, now);
  const row = {
    id: newId(),
    name: input.name,
    code: input.code,
    addressLine1: input.addressLine1,
    addressLine2: input.addressLine2 ?? null,
    city: input.city,
    stateCode: input.stateCode,
    postalCode: input.postalCode,
    phoneE164: input.phone ?? null,
    gstin: input.gstin ?? null,
    status: 'active' as const,
    archivedAt: null,
    deletionStartedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  await runBatch(tdb.db, [
    ...(cap.guard ? [cap.guard] : []),
    repo.insertBranch(tdb, row),
    branchAudit(tdb, actor, 'branch.created', row.id, now, { name: row.name, code: row.code }),
  ]).catch((error: unknown) => codeConflict(error, cap));
  return { ...row, tenantId: tdb.tenantId } satisfies Branch;
}

export async function updateBranch(
  tdb: TenantDb,
  id: string,
  input: UpdateBranchInput,
  now: number,
  actor: AuditActor,
) {
  const current = await getBranch(tdb, id);
  if (current.status === 'archived') {
    throw errors.conflict('Restore the branch before editing it');
  }
  await requireUsable(tdb, now);
  const { phone, ...rest } = input;
  const patch = {
    ...withoutUndefined(rest),
    ...(phone === undefined ? {} : { phoneE164: phone }),
    updatedAt: now,
  };

  // The GSTIN must match the state after the change, whichever of the two changed.
  const gstin = patch.gstin === undefined ? current.gstin : patch.gstin;
  const stateCode = patch.stateCode ?? current.stateCode;
  if (gstin && gstin.slice(0, 2) !== stateCode) {
    throw errors.validation([{ path: 'gstin', message: GSTIN_STATE_MISMATCH }]);
  }

  const diff = changes(current, patch);
  if (Object.keys(diff).length === 0) return current;
  await tdb.db
    .batch([
      repo.updateBranch(tdb, id, patch),
      branchAudit(tdb, actor, 'branch.updated', id, now, { changes: diff }),
    ])
    .catch(codeConflict);
  return getBranch(tdb, id);
}

/** Archiving hides the branch from day-to-day use but keeps its history. Idempotent. */
export async function setArchived(
  tdb: TenantDb,
  id: string,
  archived: boolean,
  now: number,
  actor: AuditActor,
) {
  const current = await getBranch(tdb, id);
  if ((current.status === 'archived') === archived) return current;
  // Some of its rows are gone already (D-251).
  if (current.deletionStartedAt !== null) throw errors.conflict('This outlet is being deleted');
  // Archiving is always allowed (it frees capacity); restoring needs room on the plan.
  const cap = archived ? undefined : await branchCapacity(tdb, now);
  // A table with orders not billed is billed before it is archived (D-226).
  if (archived) {
    const gaps = await billingGaps(tdb, { branchId: id });
    if (gaps.waitingOrders.length + gaps.unbilledOrders.length > 0) {
      throw errors.billRequired(gaps.waitingOrders, gaps.unbilledOrders);
    }
  }
  await runBatch(tdb.db, [
    ...(cap?.guard ? [cap.guard] : []),
    ...(archived
      ? [batchAssertion(tdb.db, 'dining_nothing_to_bill', nothingToBillSql(tdb, { branchId: id }))]
      : []),
    repo.updateBranch(tdb, id, {
      status: archived ? 'archived' : 'active',
      archivedAt: archived ? now : null,
      updatedAt: now,
    }),
    // Waiters stop serving every table of an archived outlet.
    ...(archived
      ? [
          releaseActive(tdb, { branchId: id }, 'table_archived', actor.userId, now),
          // …and every table's sitting ends.
          ...closeOpen(tdb, { branchId: id }, 'table_archived', null, now),
        ]
      : []),
    branchAudit(tdb, actor, archived ? 'branch.archived' : 'branch.restored', id, now),
  ]).catch((error: unknown) => {
    cap?.rethrowLimit(error);
    // When archiving the only assertion is that nothing is left to bill (D-226).
    if (archived && isBatchAssertionFailure(error)) throw errors.billRequired([], []);
    throw error;
  });
  return getBranch(tdb, id);
}
