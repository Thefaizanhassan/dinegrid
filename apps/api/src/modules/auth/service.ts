import type { ChangePasswordInput, LoginInput } from '@dinegrid/shared';
import { runBatch, type Database } from '../../db/client';
import type { AuthContext } from '../../env';
import { sha256Hex } from '../../lib/crypto';
import { AppError, errors } from '../../lib/errors';
import * as rateLimit from '../../lib/rate-limit';
import { MINUTE_MS } from '../../lib/time';
import { hashPassword, verifyAgainstDummy, verifyPassword } from './password';
import { defaultTenantId } from '../tenancy/service';
import * as repo from './repo';
import { auditEntry, type AuditActor } from '../audit/service';
import { buildSession, type SessionMeta } from './sessions';

/** All login attempts from one IP address. */
export const LOGIN_IP_RULE = { limit: 30, windowMs: 15 * MINUTE_MS };
/** Failed attempts against one account, whatever the IP. */
export const LOGIN_ACCOUNT_FAILURE_RULE = { limit: 5, windowMs: 15 * MINUTE_MS };

const INVALID_CREDENTIALS = 'Invalid email or password';

async function accountKey(email: string) {
  // Hashed, so the rate_limits table never stores email addresses.
  return `login:account:${await sha256Hex(email)}`;
}

/**
 * Signs a user in.
 *
 * Errors are deliberately uniform: an unknown email, a user without a password and a
 * wrong password all answer 401 "Invalid email or password" after the same amount of
 * hashing work, so the endpoint does not reveal which emails have accounts.
 */
export async function login(
  db: Database,
  d1: D1Database,
  input: LoginInput,
  meta: SessionMeta,
  now: number,
  requestId: string | null = null,
) {
  const audit = (userId: string, action: 'auth.login_succeeded' | 'auth.login_failed', data = {}) =>
    auditEntry(
      db,
      { userId, ip: meta.ip, requestId },
      { tenantId: null, action, entityType: 'user', entityId: userId, data },
      now,
    );

  await rateLimit.enforce(d1, `login:ip:${meta.ip ?? 'unknown'}`, LOGIN_IP_RULE, now);

  const failureKey = await accountKey(input.email);
  const failures = await rateLimit.peek(d1, failureKey, LOGIN_ACCOUNT_FAILURE_RULE, now);
  if (failures.count >= LOGIN_ACCOUNT_FAILURE_RULE.limit) {
    throw errors.rateLimited(failures.retryAfterMs / 1000);
  }

  const user = await repo.findUserByEmail(db, input.email);
  if (!user?.passwordHash) {
    await verifyAgainstDummy(input.password);
    await rateLimit.hit(d1, failureKey, LOGIN_ACCOUNT_FAILURE_RULE, now);
    throw errors.unauthenticated(INVALID_CREDENTIALS);
  }

  const { valid, needsRehash } = await verifyPassword(input.password, user.passwordHash);
  if (!valid) {
    await rateLimit.hit(d1, failureKey, LOGIN_ACCOUNT_FAILURE_RULE, now);
    await audit(user.id, 'auth.login_failed', { reason: 'wrong_password' });
    throw errors.unauthenticated(INVALID_CREDENTIALS);
  }
  // Only revealed to someone who knows the password.
  if (user.status !== 'active') {
    await audit(user.id, 'auth.login_failed', { reason: 'account_disabled' });
    throw errors.forbidden('This account has been disabled');
  }

  await rateLimit.reset(d1, failureKey);
  const { token, session } = await buildSession(
    { userId: user.id, activeTenantId: await defaultTenantId(db, user.id), ...meta },
    now,
  );
  await runBatch(db, [
    ...(needsRehash
      ? [repo.updatePasswordHash(db, user.id, await hashPassword(input.password), now)]
      : []),
    repo.insertSession(db, session),
    audit(user.id, 'auth.login_succeeded'),
  ]);
  return { token, session, user };
}

export async function logout(db: Database, auth: AuthContext | undefined, now: number) {
  if (auth) await repo.revokeSession(db, auth.session.id, now);
}

/** Changes the password and signs out every other session of the user. */
export async function changePassword(
  db: Database,
  auth: AuthContext,
  input: ChangePasswordInput,
  now: number,
  actor: AuditActor,
) {
  const user = await repo.findUserById(db, auth.user.id);
  if (!user?.passwordHash) throw errors.unauthenticated();

  const { valid } = await verifyPassword(input.currentPassword, user.passwordHash);
  if (!valid) {
    throw new AppError('VALIDATION_FAILED', 'Current password is incorrect', {
      details: { fields: [{ path: 'currentPassword', message: 'Current password is incorrect' }] },
    });
  }
  if (input.newPassword === input.currentPassword) {
    throw errors.validation([
      { path: 'newPassword', message: 'New password must differ from the current one' },
    ]);
  }

  await db.batch([
    repo.updatePasswordHash(db, user.id, await hashPassword(input.newPassword), now),
    repo.revokeUserSessions(db, user.id, now, auth.session.id),
    auditEntry(
      db,
      actor,
      { tenantId: null, action: 'auth.password_changed', entityType: 'user', entityId: user.id },
      now,
    ),
  ]);
}
