import {
  PASSWORD_RESET_LINK_HOURS,
  type PasswordResetInput,
  type PasswordResetLinkDto,
} from '@dinegrid/shared';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import type { Database } from '../../db/client';
import { randomToken, sha256Hex } from '../../lib/crypto';
import { AppError, errors } from '../../lib/errors';
import { newId } from '../../lib/id';
import * as rateLimit from '../../lib/rate-limit';
import { MINUTE_MS } from '../../lib/time';
import { auditEntry, type AuditActor } from '../audit/service';
import * as platformRepo from '../platform/repo';
import { hashPassword } from './password';
import * as repo from './repo';

/**
 * Password reset links (D-205). DineGrid sends no email yet, so a Super Admin makes a link
 * when an owner asks support, and passes it on. The link carries a random token in its
 * #fragment (kept out of server logs and Referer headers); only the token's SHA-256 is
 * stored. A link works once, for PASSWORD_RESET_LINK_HOURS; a newer link ends older ones.
 * Using it sets the password and signs the person out everywhere.
 */

const HOUR_MS = 60 * MINUTE_MS;
/** Reset attempts from one IP address. */
export const RESET_IP_RULE = { limit: 20, windowMs: 15 * MINUTE_MS };

const linkNotValid = () =>
  new AppError(
    'BAD_REQUEST',
    'This link has expired or was already used. Ask DineGrid support for a new one.',
  );

export async function createResetLink(
  db: Database,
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
  return {
    url: `${origin}/reset-password#token=${token}`,
    expiresAt,
    user: { id: person.id, displayName: person.displayName, email: person.email },
  };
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
