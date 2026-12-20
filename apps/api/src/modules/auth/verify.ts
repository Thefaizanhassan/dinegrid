import {
  EMAIL_VERIFICATION_MINUTES,
  type ChangeEmailInput,
  type EmailOutcome,
} from '@dinegrid/shared';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import type { Database } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import type { AuthContext } from '../../env';
import { isDevelopment } from '../../lib/config';
import { randomToken, sha256Hex } from '../../lib/crypto';
import { sendEmail, verificationEmail } from '../../lib/email';
import { AppError, errors } from '../../lib/errors';
import { newId } from '../../lib/id';
import * as rateLimit from '../../lib/rate-limit';
import { MINUTE_MS } from '../../lib/time';
import { auditEntry } from '../audit/service';
import { verifyPassword } from './password';
import * as repo from './repo';

/**
 * Email verification (D-227). A new account gets a link by email; until it is opened the
 * account is frozen: only the Account section works (sign in and out, read `/auth/me`,
 * send the link again, correct the address). The link carries a random token; only its
 * SHA-256 is stored; it works once, for EMAIL_VERIFICATION_MINUTES, and a newer link ends
 * the older ones.
 */

/** "Send the link again" and address corrections, per account. */
export const RESEND_USER_RULE = { limit: 5, windowMs: 60 * MINUTE_MS };
/** Verification attempts from one IP address (tokens are 256-bit; this stops noisy probing). */
export const VERIFY_IP_RULE = { limit: 30, windowMs: 15 * MINUTE_MS };

export type EmailEnv = Pick<Env, 'APP_ENV' | 'EMAIL' | 'EMAIL_FROM'>;

export type LinkSent = {
  emailed: EmailOutcome;
  /**
   * Local development and tests only, when no email service is configured: the link, so
   * the account can still be verified there. Never returned in staging or production.
   */
  devUrl?: string;
};

const linkNotValid = () =>
  new AppError(
    'BAD_REQUEST',
    'This link has expired or was already used. Sign in and send a new one from Account.',
  );

/** Statements that make a new link (ending older ones), and the link itself. */
export async function newVerificationLink(
  db: Database,
  user: { id: string; email: string },
  baseUrl: string,
  now: number,
) {
  const token = randomToken(32);
  return {
    url: `${baseUrl}/verify-email?token=${token}`,
    statements: [
      repo.endVerificationLinks(db, user.id, now),
      repo.insertVerificationLink(db, {
        id: newId(),
        userId: user.id,
        email: user.email,
        tokenHash: await sha256Hex(token),
        createdAt: now,
        expiresAt: now + EMAIL_VERIFICATION_MINUTES * MINUTE_MS,
      }),
    ] as const,
  };
}

/** Emails a made link; in local development, hands it back when nothing could be sent. */
export async function emailVerificationLink(
  env: EmailEnv,
  person: { email: string; displayName: string },
  url: string,
): Promise<LinkSent> {
  const emailed = await sendEmail(env, {
    kind: 'verify_email',
    to: person.email,
    ...verificationEmail(person.displayName, url),
  });
  return emailed !== 'sent' && isDevelopment(env) ? { emailed, devUrl: url } : { emailed };
}

/** "Send the link again" from the Account section. */
export async function resendVerification(
  db: Database,
  d1: D1Database,
  env: EmailEnv,
  auth: AuthContext,
  baseUrl: string,
  now: number,
): Promise<LinkSent> {
  if (auth.user.emailVerified) throw errors.conflict('Your email address is already verified');
  await rateLimit.enforce(d1, `verify:resend:${auth.user.id}`, RESEND_USER_RULE, now);
  const link = await newVerificationLink(db, auth.user, baseUrl, now);
  await db.batch([...link.statements]);
  return emailVerificationLink(env, auth.user, link.url);
}

/** Opening the emailed link: the account is verified and everything opens up. */
export async function verifyEmail(
  db: Database,
  d1: D1Database,
  token: string,
  meta: { ip: string | null; requestId: string | null },
  now: number,
) {
  await rateLimit.enforce(d1, `verify:ip:${meta.ip ?? 'unknown'}`, VERIFY_IP_RULE, now);
  const link = await repo.findVerificationLink(db, await sha256Hex(token));
  if (!link || link.usedAt !== null || link.expiresAt <= now) throw linkNotValid();
  try {
    await db.batch([
      // Used twice at once, or the address changed since it was sent: refused.
      batchAssertion(
        db,
        'verification_link_open',
        repo.verificationLinkOpenSql(link.id, link.userId, link.email, now),
      ),
      repo.endVerificationLinks(db, link.userId, now),
      repo.markEmailVerified(db, link.userId, now),
      auditEntry(
        db,
        { userId: link.userId, ip: meta.ip, requestId: meta.requestId },
        {
          tenantId: null,
          action: 'auth.email_verified',
          entityType: 'user',
          entityId: link.userId,
          data: { email: link.email },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) throw linkNotValid();
    throw error;
  }
  return { email: link.email };
}

/**
 * Correcting the address before it is verified (a typo at sign-up). The password proves it
 * is the account's owner; a new link goes to the new address and older links stop working.
 */
export async function changeUnverifiedEmail(
  db: Database,
  d1: D1Database,
  env: EmailEnv,
  auth: AuthContext,
  input: ChangeEmailInput,
  meta: { ip: string | null; requestId: string | null },
  baseUrl: string,
  now: number,
): Promise<LinkSent & { email: string }> {
  if (auth.user.emailVerified) {
    throw errors.conflict('Your email address is verified. Ask DineGrid support to change it.');
  }
  await rateLimit.enforce(d1, `verify:resend:${auth.user.id}`, RESEND_USER_RULE, now);
  const user = await repo.findUserById(db, auth.user.id);
  if (!user?.passwordHash || !(await verifyPassword(input.password, user.passwordHash)).valid) {
    throw errors.validation([{ path: 'password', message: 'Password is incorrect' }]);
  }
  if (input.email === user.email) {
    // Same address: just a new link.
    return { ...(await resendVerification(db, d1, env, auth, baseUrl, now)), email: user.email };
  }
  const link = await newVerificationLink(db, { id: user.id, email: input.email }, baseUrl, now);
  try {
    await db.batch([
      repo.changeUnverifiedEmail(db, user.id, input.email, now),
      ...link.statements,
      auditEntry(
        db,
        { userId: user.id, ip: meta.ip, requestId: meta.requestId },
        {
          tenantId: null,
          action: 'auth.email_changed',
          entityType: 'user',
          entityId: user.id,
          data: { email: input.email, before: user.email },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isUniqueViolation(error, 'users.email')) {
      throw errors.conflict('Another account uses this email address', {
        fields: [{ path: 'email', message: 'Another account uses this email address' }],
      });
    }
    throw error;
  }
  const sent = await emailVerificationLink(
    env,
    { email: input.email, displayName: user.displayName },
    link.url,
  );
  return { ...sent, email: input.email };
}
