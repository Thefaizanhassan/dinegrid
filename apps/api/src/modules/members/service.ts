import {
  canAssign,
  INVITATION_TTL_DAYS,
  type InvitationDto,
  type InviteMemberInput,
  type MemberDto,
  type RoleScope,
  type UpdateMemberInput,
} from '@dinegrid/shared';
import type { Invitation } from '../../db/schema';
import type { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { randomToken, sha256Hex } from '../../lib/crypto';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import { DAY_MS, HOUR_MS } from '../../lib/time';
import { runBatch } from '../../db/client';
import { releaseActive } from '../assignments/repo';
import { auditEntry, changes, type AuditActor } from '../audit/service';
import { requireUsable, staffSeatCapacity } from '../subscriptions/service';
import * as attendance from '../attendance/repo';
import * as repo from './repo';

/** Invitations one restaurant may create per hour. */
export const INVITE_TENANT_RULE = { limit: 50, windowMs: HOUR_MS };

const CANNOT_ASSIGN = 'You cannot give this role or these branches';

function memberAudit(
  tdb: TenantDb,
  actor: AuditActor,
  action:
    | 'member.invited'
    | 'member.invitation_revoked'
    | 'member.updated'
    | 'member.disabled'
    | 'member.enabled',
  entity: { type: 'membership' | 'invitation'; id: string },
  now: number,
  data: Record<string, unknown> = {},
) {
  return auditEntry(
    tdb.db,
    actor,
    { tenantId: tdb.tenantId, action, entityType: entity.type, entityId: entity.id, data },
    now,
  );
}

type Member = Awaited<ReturnType<typeof repo.listMembers>>[number] & { branchIds: string[] };

function actorScope(ctx: TenantContext): RoleScope {
  return ctx.membership;
}

/** What a member can see of other members: tenant-wide sees all; others their branches. */
function isVisible(ctx: TenantContext, target: Member): boolean {
  if (ctx.membership.allBranches || target.membershipId === ctx.membership.id) return true;
  return !target.allBranches && target.branchIds.some((b) => ctx.membership.branchIds.includes(b));
}

function toMemberDto(m: Member): MemberDto {
  return {
    membershipId: m.membershipId,
    userId: m.userId,
    email: m.email,
    displayName: m.displayName,
    role: m.role,
    allBranches: m.allBranches,
    branchIds: m.allBranches ? [] : m.branchIds,
    status: m.status,
    createdAt: m.createdAt,
  };
}

export function toInvitationDto(inv: Invitation, now: number): InvitationDto {
  return {
    id: inv.id,
    name: inv.name,
    phoneE164: inv.phoneE164,
    email: inv.email,
    role: inv.role,
    allBranches: inv.allBranches,
    branchIds: inv.branchIds,
    status: inv.status,
    expired: inv.status === 'pending' && now >= inv.expiresAt,
    expiresAt: inv.expiresAt,
    createdAt: inv.createdAt,
  };
}

/** 422 unless every id is an active branch of this restaurant. */
async function assertActiveBranches(tdb: TenantDb, ids: readonly string[]) {
  const found = await repo.activeBranchIds(tdb, ids);
  if (found.length !== ids.length) {
    throw errors.validation([{ path: 'branchIds', message: 'Unknown or archived branch' }]);
  }
}

async function loadMember(tdb: TenantDb, ctx: TenantContext, membershipId: string) {
  const row = isUuid(membershipId) ? await repo.findMember(tdb, membershipId) : undefined;
  if (!row) throw errors.notFound('Member');
  const branchIds = (await repo.branchIdsByMembership(tdb, [row.membershipId])).get(
    row.membershipId,
  );
  const member: Member = { ...row, branchIds: branchIds ?? [] };
  if (!isVisible(ctx, member)) throw errors.notFound('Member');
  return member;
}

export async function listMembers(tdb: TenantDb, ctx: TenantContext) {
  const [rows, branchMap] = await Promise.all([
    repo.listMembers(tdb),
    repo.branchIdsByMembership(tdb),
  ]);
  return rows
    .map((r) => ({ ...r, branchIds: branchMap.get(r.membershipId) ?? [] }))
    .filter((m) => isVisible(ctx, m))
    .map(toMemberDto);
}

/**
 * Creates an invitation and returns it with its one-time token (shown once to the inviter,
 * to copy or send on WhatsApp, and emailed when an address is given; D-227). A new
 * invitation for the same mobile number or email replaces the open one.
 */
export async function inviteMember(
  tdb: TenantDb,
  ctx: TenantContext,
  actor: AuditActor & { userId: string },
  input: InviteMemberInput,
  now: number,
) {
  const scope = { role: input.role, allBranches: input.allBranches, branchIds: input.branchIds };
  if (!canAssign(actorScope(ctx), scope)) throw errors.forbidden(CANNOT_ASSIGN);
  await assertActiveBranches(tdb, input.branchIds);

  const email = input.email ?? null;
  const existing = email ? await repo.findMemberByEmail(tdb, email) : undefined;
  if (existing) {
    throw errors.conflict(
      existing.status === 'active'
        ? 'This person is already a member'
        : 'This person is a disabled member; enable them instead',
      { fields: [{ path: 'email', message: 'Already a member of this restaurant' }] },
    );
  }

  const person = { phoneE164: input.phone, email };
  const cap = await staffSeatCapacity(tdb, now, person);
  const token = randomToken();
  const invitation = {
    id: newId(),
    name: input.name,
    phoneE164: input.phone,
    email,
    role: input.role,
    allBranches: input.allBranches,
    branchIds: input.allBranches ? [] : input.branchIds,
    tokenHash: await sha256Hex(token),
    invitedByUserId: actor.userId,
    status: 'pending' as const,
    expiresAt: now + INVITATION_TTL_DAYS * DAY_MS,
    acceptedAt: null,
    acceptedByUserId: null,
    revokedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  await runBatch(tdb.db, [
    ...(cap.guard ? [cap.guard] : []),
    repo.revokePendingInvitation(tdb, person, now),
    repo.insertInvitation(tdb, invitation),
    memberAudit(tdb, actor, 'member.invited', { type: 'invitation', id: invitation.id }, now, {
      name: invitation.name,
      phone: invitation.phoneE164,
      email: invitation.email,
      role: invitation.role,
      allBranches: invitation.allBranches,
      branchIds: invitation.branchIds,
    }),
  ]).catch((error: unknown) => {
    cap.rethrowLimit(error);
    throw error;
  });
  return { invitation: { ...invitation, tenantId: tdb.tenantId }, token };
}

export async function listInvitations(tdb: TenantDb, ctx: TenantContext, now: number) {
  const rows = await repo.listInvitations(tdb, 'pending');
  return rows.filter((inv) => canAssign(actorScope(ctx), inv)).map((i) => toInvitationDto(i, now));
}

export async function revokeInvitation(
  tdb: TenantDb,
  ctx: TenantContext,
  invitationId: string,
  now: number,
  actor: AuditActor,
) {
  const inv = isUuid(invitationId) ? await repo.findInvitation(tdb, invitationId) : undefined;
  if (!inv || !canAssign(actorScope(ctx), inv)) throw errors.notFound('Invitation');
  if (inv.status !== 'pending') throw errors.conflict('This invitation is no longer open');
  await tdb.db.batch([
    repo.revokeInvitation(tdb, inv.id, now),
    memberAudit(tdb, actor, 'member.invitation_revoked', { type: 'invitation', id: inv.id }, now, {
      name: inv.name,
      email: inv.email,
    }),
  ]);
}

/** Changes a member's role and/or branches. Nobody can change themselves or an owner. */
export async function updateMember(
  tdb: TenantDb,
  ctx: TenantContext,
  membershipId: string,
  input: UpdateMemberInput,
  now: number,
  actor: AuditActor,
) {
  const target = await loadMember(tdb, ctx, membershipId);
  if (target.membershipId === ctx.membership.id) {
    throw errors.forbidden('You cannot change your own role or branches');
  }
  if (!canAssign(actorScope(ctx), target)) throw errors.forbidden(CANNOT_ASSIGN);

  const next: RoleScope = {
    role: input.role ?? target.role,
    allBranches: input.allBranches ?? target.allBranches,
    branchIds: input.allBranches === undefined ? target.branchIds : (input.branchIds ?? []),
  };
  if (!canAssign(actorScope(ctx), next)) throw errors.forbidden(CANNOT_ASSIGN);
  if (input.branchIds) await assertActiveBranches(tdb, input.branchIds);

  const diff = changes(
    { role: target.role, allBranches: target.allBranches, branchIds: [...target.branchIds].sort() },
    { role: next.role, allBranches: next.allBranches, branchIds: [...next.branchIds].sort() },
  );
  if (Object.keys(diff).length === 0) return toMemberDto(target);
  await requireUsable(tdb, now);

  const scopeChanged = 'allBranches' in diff || 'branchIds' in diff;
  await tdb.db.batch([
    repo.updateMembership(tdb, target.membershipId, {
      role: next.role,
      allBranches: next.allBranches,
      updatedAt: now,
    }),
    // A scope change replaces the branch list in the same transaction.
    ...(scopeChanged ? [repo.deleteMembershipBranches(tdb, target.membershipId)] : []),
    ...(scopeChanged && !next.allBranches
      ? [repo.insertMembershipBranches(tdb, target.membershipId, next.branchIds, now)]
      : []),
    // Tables in outlets they no longer work in, or all of them if the new role does not
    // serve tables, are released (read after the changes above, in the same transaction).
    releaseActive(
      tdb,
      { noLongerAllowedFor: target.membershipId },
      'staff_changed',
      actor.userId,
      now,
    ),
    memberAudit(
      tdb,
      actor,
      'member.updated',
      { type: 'membership', id: target.membershipId },
      now,
      {
        userId: target.userId,
        changes: diff,
      },
    ),
  ]);
  return loadMember(tdb, ctx, membershipId).then(toMemberDto);
}

/** Disables or re-enables a member. A disabled member loses access on their next request. */
export async function setMemberStatus(
  tdb: TenantDb,
  ctx: TenantContext,
  membershipId: string,
  status: 'active' | 'disabled',
  now: number,
  actor: AuditActor,
) {
  const target = await loadMember(tdb, ctx, membershipId);
  if (target.membershipId === ctx.membership.id) {
    throw errors.forbidden('You cannot disable or enable yourself');
  }
  if (!canAssign(actorScope(ctx), target)) throw errors.forbidden(CANNOT_ASSIGN);
  if (target.status !== status) {
    // Disabling is always allowed (it frees a seat); enabling needs a free seat.
    const cap = status === 'active' ? await staffSeatCapacity(tdb, now) : undefined;
    await runBatch(tdb.db, [
      ...(cap?.guard ? [cap.guard] : []),
      repo.updateMembership(tdb, target.membershipId, { status, updatedAt: now }),
      ...(status === 'disabled'
        ? [
            releaseActive(
              tdb,
              { waiterMembershipId: target.membershipId },
              'staff_changed',
              actor.userId,
              now,
            ),
            // They stop working here: off duty everywhere, and any shift ends (D-243).
            ...attendance.leaveWork(tdb, target.membershipId, now),
          ]
        : []),
      memberAudit(
        tdb,
        actor,
        status === 'disabled' ? 'member.disabled' : 'member.enabled',
        { type: 'membership', id: target.membershipId },
        now,
        { userId: target.userId },
      ),
    ]).catch((error: unknown) => {
      cap?.rethrowLimit(error);
      throw error;
    });
  }
  return toMemberDto({ ...target, status });
}
