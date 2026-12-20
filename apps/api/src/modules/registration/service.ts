import {
  DEFAULT_SIGNUP_PLAN,
  TRIAL_DAYS,
  type FieldIssue,
  type RegisterRestaurantInput,
} from '@dinegrid/shared';
import type { Database } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import type { NewMembership, NewTenant, NewUser } from '../../db/schema';
import { errors } from '../../lib/errors';
import { newId } from '../../lib/id';
import { TenantDb } from '../../db/tenant';
import { DAY_MS, HOUR_MS, MINUTE_MS } from '../../lib/time';
import { hashPassword } from '../auth/password';
import { auditEntry } from '../audit/service';
import { insertSession } from '../auth/repo';
import { buildSession, type SessionMeta } from '../auth/sessions';
import { newVerificationLink } from '../auth/verify';
import { findPlanByCode } from '../plans/repo';
import { insertSubscription } from '../subscriptions/repo';
import * as repo from './repo';

/** Sign-up attempts from one IP address. */
export const REGISTRATION_IP_RULE = { limit: 10, windowMs: HOUR_MS };
/** Slug availability look-ups from one IP address (the sign-up form checks as you type). */
export const SLUG_CHECK_IP_RULE = { limit: 120, windowMs: 15 * MINUTE_MS };

const SLUG_TAKEN: FieldIssue = { path: 'slug', message: 'This address is already taken' };
const EMAIL_TAKEN: FieldIssue = {
  path: 'email',
  message: 'An account with this email already exists',
};

function conflict(fields: FieldIssue[]) {
  return errors.conflict('The restaurant could not be registered', { fields });
}

/**
 * Creates a restaurant (tenant), its owner's user account, the owner membership, a trial
 * subscription and a signed-in session, all in one D1 batch: either everything exists afterwards or nothing.
 *
 * Duplicate slugs and emails are checked first, so both can be reported at once; the
 * UNIQUE indexes still decide when two sign-ups race for the same slug or email.
 *
 * The caller has already applied the rate limit and verified Turnstile.
 */
export async function registerRestaurant(
  db: Database,
  input: RegisterRestaurantInput,
  options: {
    requiresApproval: boolean;
    meta: SessionMeta;
    requestId: string | null;
    /** Base of the email verification link (D-227). */
    linkBase: string;
  },
  now: number,
) {
  const [slugTaken, emailTaken] = await Promise.all([
    repo.slugExists(db, input.slug),
    repo.emailExists(db, input.email),
  ]);
  const taken = [...(slugTaken ? [SLUG_TAKEN] : []), ...(emailTaken ? [EMAIL_TAKEN] : [])];
  if (taken.length > 0) throw conflict(taken);

  const plan = await findPlanByCode(db, input.planCode ?? DEFAULT_SIGNUP_PLAN);
  if (!plan?.isPublic) {
    throw errors.validation([{ path: 'planCode', message: 'This plan is not available' }]);
  }

  const tenant = {
    id: newId(),
    slug: input.slug,
    name: input.restaurantName,
    status: options.requiresApproval ? 'pending' : 'active',
    createdAt: now,
    updatedAt: now,
  } satisfies NewTenant;
  const user = {
    id: newId(),
    email: input.email,
    phoneE164: input.phone,
    passwordHash: await hashPassword(input.password),
    displayName: input.ownerName,
    platformRole: null,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  } satisfies NewUser;
  const membership = {
    id: newId(),
    tenantId: tenant.id,
    userId: user.id,
    role: 'owner',
    allBranches: true,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  } satisfies NewMembership;
  const subscription = {
    id: newId(),
    planId: plan.id,
    status: 'trialing' as const,
    billingPeriod: null,
    trialEndsAt: now + TRIAL_DAYS * DAY_MS,
    currentPeriodEnd: null,
    createdAt: now,
    updatedAt: now,
  };
  const { token, session } = await buildSession(
    { userId: user.id, activeTenantId: tenant.id, ...options.meta },
    now,
  );

  // The account starts unverified; the link goes out once everything is stored (D-227).
  const verification = await newVerificationLink(db, user, options.linkBase, now);

  try {
    await db.batch([
      repo.insertTenant(db, tenant),
      repo.insertUser(db, user),
      ...verification.statements,
      repo.insertMembership(db, membership),
      insertSubscription(new TenantDb(db, tenant.id), subscription),
      insertSession(db, session),
      auditEntry(
        db,
        { userId: user.id, ip: options.meta.ip, requestId: options.requestId },
        {
          tenantId: tenant.id,
          action: 'tenant.registered',
          entityType: 'tenant',
          entityId: tenant.id,
          data: { slug: tenant.slug, name: tenant.name, status: tenant.status },
        },
        now,
      ),
      auditEntry(
        db,
        { userId: user.id, ip: options.meta.ip, requestId: options.requestId },
        {
          tenantId: tenant.id,
          action: 'subscription.started',
          entityType: 'subscription',
          entityId: subscription.id,
          data: { plan: plan.code, status: 'trialing', trialEndsAt: subscription.trialEndsAt },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isUniqueViolation(error, 'tenants.slug')) throw conflict([SLUG_TAKEN]);
    if (isUniqueViolation(error, 'users.email')) throw conflict([EMAIL_TAKEN]);
    throw error;
  }

  return {
    tenant,
    user,
    membership,
    subscription,
    plan,
    token,
    session,
    verifyUrl: verification.url,
  };
}

export type SlugAvailability =
  | { slug: string; available: true }
  | { slug: string; available: false; reason: 'invalid' | 'reserved' | 'taken'; message: string };

export async function checkSlug(
  db: Database,
  slug: string,
  validation: { success: true } | { success: false; reserved: boolean; message: string },
): Promise<SlugAvailability> {
  if (!validation.success) {
    return {
      slug,
      available: false,
      reason: validation.reserved ? 'reserved' : 'invalid',
      message: validation.message,
    };
  }
  if (await repo.slugExists(db, slug)) {
    return { slug, available: false, reason: 'taken', message: SLUG_TAKEN.message };
  }
  return { slug, available: true };
}
