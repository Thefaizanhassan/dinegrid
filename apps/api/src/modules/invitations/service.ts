import type { AcceptInvitationInput, FieldIssue, InvitationLookupDto } from '@dinegrid/shared';
import { runBatch, type Database } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import type { NewUser } from '../../db/schema';
import { TenantDb } from '../../db/tenant';
import type { AuthContext } from '../../env';
import { sha256Hex } from '../../lib/crypto';
import { AppError, errors } from '../../lib/errors';
import { newId } from '../../lib/id';
import { MINUTE_MS } from '../../lib/time';
import { hashPassword } from '../auth/password';
import * as authRepo from '../auth/repo';
import { buildSession, type SessionMeta } from '../auth/sessions';
import { newVerificationLink } from '../auth/verify';
import { auditEntry } from '../audit/service';
import * as members from '../members/repo';
import { joinCapacity } from '../subscriptions/service';
import * as repo from './repo';

/** Look-ups and acceptances per IP address (tokens are 256-bit; this stops noisy probing). */
export const INVITATION_TOKEN_IP_RULE = { limit: 30, windowMs: 15 * MINUTE_MS };

const NOT_FOUND = 'Invitation not found or expired';

/** The open invitation for a token, with its restaurant, or 404. */
async function findOpen(db: Database, token: string, now: number) {
  const row = await repo.findByTokenHash(db, await sha256Hex(token));
  if (
    !row ||
    row.invitation.status !== 'pending' ||
    now >= row.invitation.expiresAt ||
    row.tenant.status === 'closed'
  ) {
    throw new AppError('NOT_FOUND', NOT_FOUND);
  }
  return row;
}

/** What the accept page shows before the person commits. */
export async function lookup(
  db: Database,
  token: string,
  now: number,
): Promise<InvitationLookupDto> {
  const { invitation, tenant } = await findOpen(db, token, now);
  const user = invitation.email ? await authRepo.findUserByEmail(db, invitation.email) : undefined;
  return {
    tenantName: tenant.name,
    name: invitation.name,
    email: invitation.email,
    role: invitation.role,
    expiresAt: invitation.expiresAt,
    accountExists: user !== undefined,
  };
}

/**
 * Accepts an invitation.
 * - An invitation sent without an email (D-227) takes the person's own address from the body.
 * - The email has an account: the caller must be signed in as that account.
 * - It has none: the body supplies a name and password, the account is created and signed in.
 *   A new account starts unverified, like a sign-up: whoever holds the link chose or was
 *   given the address, so the address itself is proven by the verification link it gets.
 * Membership, branch scope, the invitation update and the session change are one batch.
 */
export async function accept(
  db: Database,
  auth: AuthContext | undefined,
  input: AcceptInvitationInput,
  meta: SessionMeta,
  now: number,
  linkBase: string,
  requestId: string | null = null,
) {
  const { invitation, tenant } = await findOpen(db, input.token, now);
  const tdb = new TenantDb(db, invitation.tenantId);
  const email = invitation.email ?? input.email;
  if (!email) {
    throw errors.validation([{ path: 'email', message: 'Enter your email address' }]);
  }
  const existing = await authRepo.findUserByEmail(db, email);

  let newUser: NewUser | undefined;
  let userId: string;
  let existingSessionId: string | undefined;
  if (existing) {
    if (auth?.user.id !== existing.id) {
      throw new AppError('CONFLICT', `Sign in as ${email} to accept this invitation`, {
        details: { reason: 'sign_in_required' },
      });
    }
    userId = existing.id;
    existingSessionId = auth.session.id;
    if (await members.findMemberByUser(tdb, userId)) {
      throw new AppError('CONFLICT', 'You are already a member of this restaurant', {
        details: { reason: 'already_member' },
      });
    }
  } else {
    const missing: FieldIssue[] = [];
    if (!input.displayName) missing.push({ path: 'displayName', message: 'Name is required' });
    if (!input.password) missing.push({ path: 'password', message: 'Password is required' });
    if (!input.displayName || !input.password) throw errors.validation(missing);
    userId = newId();
    newUser = {
      id: userId,
      email,
      phoneE164: invitation.phoneE164,
      emailVerifiedAt: null,
      passwordHash: await hashPassword(input.password),
      displayName: input.displayName,
      platformRole: null,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };
  }

  // Branches archived since the invitation was sent are dropped from the scope.
  const branchIds = invitation.allBranches
    ? []
    : await members.activeBranchIds(tdb, invitation.branchIds);
  const membership = {
    id: newId(),
    userId,
    role: invitation.role,
    allBranches: invitation.allBranches,
    status: 'active' as const,
    createdAt: now,
    updatedAt: now,
  };
  const cap = await joinCapacity(tdb, now);
  const session = newUser
    ? await buildSession({ userId, activeTenantId: tenant.id, ...meta }, now)
    : undefined;
  const verification = newUser
    ? await newVerificationLink(db, { id: userId, email }, linkBase, now)
    : undefined;

  try {
    await runBatch(db, [
      ...(cap.guard ? [cap.guard] : []),
      ...(newUser ? [authRepo.insertUser(db, newUser)] : []),
      ...(verification ? verification.statements : []),
      members.insertMembership(tdb, membership),
      ...(branchIds.length > 0
        ? [members.insertMembershipBranches(tdb, membership.id, branchIds, now)]
        : []),
      members.markInvitationAccepted(tdb, invitation.id, userId, now),
      auditEntry(
        db,
        { userId, ip: meta.ip, requestId },
        {
          tenantId: tenant.id,
          action: 'member.joined',
          entityType: 'membership',
          entityId: membership.id,
          data: { invitationId: invitation.id, role: membership.role, newAccount: !!newUser },
        },
        now,
      ),
      session
        ? authRepo.insertSession(db, session.session)
        : authRepo.setActiveTenant(db, existingSessionId ?? '', tenant.id),
    ]);
  } catch (error) {
    cap.rethrowLimit(error);
    // Two acceptances raced: the account or membership now exists.
    if (
      isUniqueViolation(error, 'users.email') ||
      isUniqueViolation(error, 'memberships.tenant_id')
    ) {
      throw errors.conflict('This invitation has already been used');
    }
    throw error;
  }

  return {
    tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name, status: tenant.status },
    membership: { id: membership.id, role: membership.role, allBranches: membership.allBranches },
    session,
    /** A new account: the verification link to email (D-227). */
    verification: verification && newUser ? { url: verification.url, user: newUser } : undefined,
  };
}
