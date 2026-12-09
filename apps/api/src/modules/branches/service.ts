import {
  GSTIN_STATE_MISMATCH,
  type BranchDto,
  type CreateBranchInput,
  type UpdateBranchInput,
} from '@dinegrid/shared';
import { isUniqueViolation } from '../../db/errors';
import type { Branch } from '../../db/schema';
import type { TenantDb } from '../../db/tenant';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import { withoutUndefined } from '../../lib/object';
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

function codeConflict(error: unknown): never {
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

export async function createBranch(tdb: TenantDb, input: CreateBranchInput, now: number) {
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
    createdAt: now,
    updatedAt: now,
  };
  await repo.insertBranch(tdb, row).catch(codeConflict);
  return { ...row, tenantId: tdb.tenantId } satisfies Branch;
}

export async function updateBranch(
  tdb: TenantDb,
  id: string,
  input: UpdateBranchInput,
  now: number,
) {
  const current = await getBranch(tdb, id);
  if (current.status === 'archived') {
    throw errors.conflict('Restore the branch before editing it');
  }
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

  const updated = await repo.updateBranch(tdb, id, patch).catch(codeConflict);
  if (!updated) throw errors.notFound('Branch');
  return updated;
}

/** Archiving hides the branch from day-to-day use but keeps its history. Idempotent. */
export async function setArchived(tdb: TenantDb, id: string, archived: boolean, now: number) {
  const current = await getBranch(tdb, id);
  if ((current.status === 'archived') === archived) return current;
  const updated = await repo.updateBranch(tdb, id, {
    status: archived ? 'archived' : 'active',
    archivedAt: archived ? now : null,
    updatedAt: now,
  });
  if (!updated) throw errors.notFound('Branch');
  return updated;
}
