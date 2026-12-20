import {
  PASSWORD_RESET_EMAIL_MINUTES,
  PASSWORD_RESET_LINK_HOURS,
  type EmailOutcome,
  type PasswordResetInput,
  type PasswordResetLinkDto,
} from '@dinegrid/shared';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import type { Database } from '../../db/client';
import { isDevelopment } from '../../lib/config';
import { randomToken, sha256Hex } from '../../lib/crypto';
import { passwordResetEmail, sendEmail } from '../../lib/email';
import { AppError, errors } from '../../lib/errors';
import { newId } from '../../lib/id';
import * as rateLimit from '../../lib/rate-limit';
import { HOUR_MS, MINUTE_MS } from '../../lib/time';
import { auditEntry, type AuditActor } from '../audit/service';
import * as platformRepo from '../platform/repo';
import { hashPassword } from './password';
import * as repo from './repo';

/**
 * Password reset links (D-205, D-227). A person asks from "Forgot password?" and gets the
 * link by email; a Super Admin can also make one for a team member (emailed too, and shown
 * so support can pass it on). The link carries a random token in its
 * #fragment (kept out of server logs and Referer headers); only the token's SHA-256 is
 * stored. A link works once, for PASSWORD_RESET_LINK_HOURS; a newer link ends older ones.
 * Using it sets the password and signs the person out everywhere.
 */

/** Reset attempts from one IP address. */
export const RESET_IP_RULE = { limit: 20, windowMs: 15 * MINUTE_MS };
/** "Forgot password?" requests per address and per IP address. */
export const FORGOT_EMAIL_RULE = { limit: 3, windowMs: HOUR_MS };
export const FORGOT_IP_RULE = { limit: 20, windowMs: HOUR_MS };

const linkNotValid = () =>
  new AppError(
    'BAD_REQUEST',
    'This link has expired or was already used. Ask for a new one from "Forgot password?".',
  );

export async function createResetLink(
  db: Database,
  env: Pick<Env, 'EMAIL' | 'EMAIL_FROM'>,
  actor: AuditActor & { userId: string },
  tenantId: string,
  userId: string,
  origin: string,
  now: number,
): Promise<PasswordResetLinkDto> {
  const person = await platformRepo.memberAccount(db, tenantId, userId);
  if (!person) throw errors.notFound('Team member');
  // Super Admin accounts are not reset from here: one admin cannot take over another.
  if (person.platformRole !== null)
    throw errors.forbidden('Super Admin passwords are not reset here');

  const token = randomToken(32);
  const expiresAt = now + PASSWORD_RESET_LINK_HOURS * HOUR_MS;
  await db.batch([
    repo.endResetLinks(db, person.id, now),
    repo.insertResetLink(db, {
      id: newId(),
      userId: person.id,
      tokenHash: await sha256Hex(token),
      createdByUserId: actor.userId,
      createdAt: now,
      expiresAt,
    }),
    auditEntry(
      db,
      actor,
      {
        tenantId,
        action: 'auth.password_reset_link_created',
        entityType: 'user',
        entityId: person.id,
        data: { email: person.email, expiresAt },
      },
      now,
    ),
  ]);
  const url = `${origin}/reset-password#token=${token}`;
  const emailed = await sendEmail(env, {
    kind: 'password_reset',
    to: person.email,
    ...passwordResetEmail(person.displayName, url, PASSWORD_RESET_LINK_HOURS * 60),
  });
  return {
    url,
    expiresAt,
    user: { id: person.id, displayName: person.displayName, email: person.email },
    emailed,
  };
}

/**
 * "Forgot password?": emails a link valid for PASSWORD_RESET_EMAIL_MINUTES when the address
 * belongs to an account. The answer is the same either way (no account, Super Admin, rate
 * limit per address reached): only the email says more, and only to its owner. Local
 * development gets the link back when no email service is configured.
 */
export async function requestPasswordReset(
  db: Database,
  d1: D1Database,
  env: Pick<Env, 'APP_ENV' | 'EMAIL' | 'EMAIL_FROM'>,
  email: string,
  meta: { ip: string | null; requestId: string | null },
  origin: string,
  now: number,
): Promise<{ devUrl?: string }> {
  await rateLimit.enforce(d1, `forgot:ip:${meta.ip ?? 'unknown'}`, FORGOT_IP_RULE, now);
  const user = await repo.findUserByEmail(db, email);
  // Super Admin passwords are not reset by email (D-205); disabled accounts stay disabled.
  if (!user || user.platformRole !== null || user.status !== 'active') return {};
  const state = await rateLimit.hit(d1, `forgot:email:${user.id}`, FORGOT_EMAIL_RULE, now);
  if (state.count > FORGOT_EMAIL_RULE.limit) return {};

  const token = randomToken(32);
  const expiresAt = now + PASSWORD_RESET_EMAIL_MINUTES * MINUTE_MS;
  await db.batch([
    repo.endResetLinks(db, user.id, now),
    repo.insertResetLink(db, {
      id: newId(),
      userId: user.id,
      tokenHash: await sha256Hex(token),
      createdByUserId: user.id,
      createdAt: now,
      expiresAt,
    }),
    auditEntry(
      db,
      { userId: user.id, ip: meta.ip, requestId: meta.requestId },
      {
        tenantId: null,
        action: 'auth.password_reset_requested',
        entityType: 'user',
        entityId: user.id,
        data: { expiresAt },
      },
      now,
    ),
  ]);
  const url = `${origin}/reset-password#token=${token}`;
  const emailed: EmailOutcome = await sendEmail(env, {
    kind: 'password_reset',
    to: user.email,
    ...passwordResetEmail(user.displayName, url, PASSWORD_RESET_EMAIL_MINUTES),
  });
  return emailed !== 'sent' && isDevelopment(env) ? { devUrl: url } : {};
}

export async function resetPassword(
  db: Database,
  d1: D1Database,
  input: PasswordResetInput,
  meta: { ip: string | null; requestId: string | null },
  now: number,
) {
  await rateLimit.enforce(d1, `reset:ip:${meta.ip ?? 'unknown'}`, RESET_IP_RULE, now);
  const link = await repo.findResetLink(db, await sha256Hex(input.token));
  if (!link || link.usedAt !== null || link.expiresAt <= now) throw linkNotValid();

  try {
    await db.batch([
      // Two tabs using one link: only the first gets through.
      batchAssertion(db, 'reset_link_open', repo.resetLinkOpenSql(link.id, now)),
      repo.endResetLinks(db, link.userId, now),
      repo.updatePasswordHash(db, link.userId, await hashPassword(input.newPassword), now),
      repo.revokeUserSessions(db, link.userId, now),
      auditEntry(
        db,
        { userId: link.userId, ip: meta.ip, requestId: meta.requestId },
        {
          tenantId: null,
          action: 'auth.password_reset',
          entityType: 'user',
          entityId: link.userId,
        },
        now,
      ),
    ]);
  } catch (err) {
    if (isBatchAssertionFailure(err)) throw linkNotValid();
    throw err;
  }
}
