import {
  CUSTOMER_HISTORY_LIMIT,
  maskPhone,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_AFTER_MS,
  OTP_TTL_MS,
  type CustomerAccountDto,
  type OtpChallengeDto,
  type RequestOtpInput,
  type UpdateCustomerPreferencesInput,
  type VerifyOtpInput,
} from '@dinegrid/shared';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch, type Database } from '../../db/client';
import { TenantDb } from '../../db/tenant';
import { isDevelopment } from '../../lib/config';
import { errors } from '../../lib/errors';
import { newId } from '../../lib/id';
import { log } from '../../lib/log';
import { otpHash, otpMatches, randomOtpCode, type OtpSender } from '../../lib/otp';
import * as rateLimit from '../../lib/rate-limit';
import { HOUR_MS } from '../../lib/time';
import { guestEvent, guestState, requireActive, type GuestResult } from '../dining/service';
import { customerPoints } from '../loyalty/service';
import * as repo from './repo';

/**
 * Sending codes costs money and can be used to bother someone, so there are several
 * allowances, each checked before anything is sent:
 * - per number, across every restaurant (nobody's phone gets flooded);
 * - per guest at a table, and per IP address (a script cannot cycle through numbers);
 * - one code per guest every `OTP_RESEND_AFTER_MS`.
 */
export const OTP_SEND_PHONE_RULE = { limit: 5, windowMs: HOUR_MS };
export const OTP_SEND_GUEST_RULE = { limit: 5, windowMs: HOUR_MS };
export const OTP_SEND_IP_RULE = { limit: 30, windowMs: HOUR_MS };
/** Tries at codes per IP address, on top of `OTP_MAX_ATTEMPTS` per code. */
export const OTP_VERIFY_IP_RULE = { limit: 60, windowMs: HOUR_MS };

export type OtpDeps = {
  db: Database;
  d1: D1Database;
  env: Pick<Env, 'APP_ENV'>;
  now: number;
  ip: string;
  sender: OtpSender | null;
};

/**
 * Sends a code to the number the guest typed. The guest must be at a table (cookie); the
 * restaurant is theirs. A new code ends the guest's earlier ones.
 */
export async function requestPhoneCode(
  deps: OtpDeps,
  token: string | undefined,
  input: RequestOtpInput,
): Promise<OtpChallengeDto> {
  const { db, d1, now, sender } = deps;
  const row = await requireActive(db, token, now);
  if (!sender) throw errors.serviceUnavailable('Phone verification is not available here');
  const tdb = new TenantDb(db, row.guest.tenantId);

  const last = (await repo.lastChallengeAt(tdb, row.guest.id))?.at ?? null;
  if (last !== null && now < last + OTP_RESEND_AFTER_MS) {
    throw errors.rateLimited((last + OTP_RESEND_AFTER_MS - now) / 1000);
  }
  await rateLimit.enforce(d1, `otp-send:ip:${deps.ip}`, OTP_SEND_IP_RULE, now);
  await rateLimit.enforce(d1, `otp-send:guest:${row.guest.id}`, OTP_SEND_GUEST_RULE, now);
  await rateLimit.enforce(d1, `otp-send:phone:${input.phone}`, OTP_SEND_PHONE_RULE, now);

  const id = newId();
  const code = randomOtpCode();
  const expiresAt = now + OTP_TTL_MS;
  await runBatch(db, [
    repo.expireOpenChallenges(tdb, row.guest.id, now),
    repo.insertChallenge(tdb, {
      id,
      guestSessionId: row.guest.id,
      phone: input.phone,
      codeHash: await otpHash(id, code),
      provider: sender.name,
      now,
      expiresAt,
    }),
  ]);

  let devCode: string | undefined;
  try {
    ({ devCode } = await sender.send({
      phone: input.phone,
      code,
      restaurantName: row.tenantName,
      expiresInMinutes: Math.round(OTP_TTL_MS / 60_000),
    }));
  } catch (error) {
    // Never log the code or the number; the challenge id is enough to find it.
    log('error', 'otp_send_failed', { provider: sender.name, challengeId: id, error });
    await runBatch(db, [repo.expireChallenge(tdb, id, now)]);
    throw errors.serviceUnavailable('The code could not be sent. Please try again shortly.');
  }
  return {
    challengeId: id,
    phoneMasked: maskPhone(input.phone),
    expiresAt,
    resendAfter: now + OTP_RESEND_AFTER_MS,
    // Belt and braces: the dev sender is only chosen in development, and only there is
    // its code passed on.
    ...(devCode !== undefined && isDevelopment(deps.env) ? { devCode } : {}),
  };
}

/**
 * Checks a code. On success the number becomes (or already is) a customer of this
 * restaurant and is linked to the guest's place at the table, all in one batch that also
 * uses up the code, so a code links once.
 */
export async function verifyPhoneCode(
  deps: OtpDeps,
  token: string | undefined,
  input: VerifyOtpInput,
): Promise<GuestResult> {
  const { db, d1, now } = deps;
  const row = await requireActive(db, token, now);
  await rateLimit.enforce(d1, `otp-verify:ip:${deps.ip}`, OTP_VERIFY_IP_RULE, now);
  const tdb = new TenantDb(db, row.guest.tenantId);

  const challenge = await repo.useAttempt(tdb, input.challengeId, row.guest.id, now);
  if (!challenge) {
    const existing = await repo.findChallenge(tdb, input.challengeId, row.guest.id);
    if (!existing) throw errors.notFound('Code');
    if (existing.consumedAt !== null) throw errors.conflict('This code was already used');
    if (existing.attempts >= OTP_MAX_ATTEMPTS) {
      throw errors.conflict('Too many wrong codes. Ask for a new code.');
    }
    throw errors.conflict('This code has expired. Ask for a new code.');
  }
  if (!(await otpMatches(challenge.id, input.code, challenge.codeHash))) {
    const left = OTP_MAX_ATTEMPTS - challenge.attempts;
    throw errors.validation([
      {
        path: 'code',
        message:
          left > 0
            ? `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.`
            : 'That code is not right. Ask for a new code.',
      },
    ]);
  }
  try {
    await runBatch(db, [
      batchAssertion(db, 'otp_challenge_unused', repo.unusedSql(tdb, challenge.id)),
      repo.consumeChallenge(tdb, challenge.id, now),
      repo.upsertCustomer(tdb, newId(), challenge.phone, now),
      repo.linkGuest(tdb, row.guest.id, challenge.phone),
      ...repo.shareName(tdb, row.guest.id, challenge.phone),
      guestEvent(tdb, row, 'dining.guest_updated', now),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) throw errors.conflict('This code was already used');
    throw error;
  }
  return guestState(db, token, now);
}

/**
 * The verified guest's account with this restaurant (D-211): their name, how long they have
 * been a customer, how many sittings, and their orders from every visit, newest first. Only
 * the phone at the table with the number verified sees it; nothing else identifies them.
 */
export async function account(
  db: Database,
  token: string | undefined,
  now: number,
): Promise<CustomerAccountDto> {
  const row = await requireActive(db, token, now);
  const customerId = row.guest.customerId;
  if (customerId === null) throw errors.forbidden('Verify your phone number to see your account');
  const tdb = new TenantDb(db, row.guest.tenantId);
  const [customer, visits, orders] = await Promise.all([
    repo.findCustomer(tdb, customerId),
    repo.countVisits(tdb, customerId),
    repo.customerOrders(tdb, customerId, CUSTOMER_HISTORY_LIMIT),
  ]);
  if (!customer) throw errors.forbidden('Verify your phone number to see your account');
  return {
    phone: maskPhone(customer.phone),
    name: customer.name,
    since: customer.createdAt,
    visits: visits?.n ?? 0,
    prefersVeg: customer.prefersVeg,
    marketingOptIn: customer.marketingOptIn,
    loyalty: await customerPoints(tdb, customer, now),
    orders: orders.map(({ diningSessionId, ...o }) => ({
      ...o,
      itemCount: Number(o.itemCount),
      thisVisit: diningSessionId === row.dining.id,
    })),
  };
}

/** The verified customer changes their own settings (D-214); nobody else can. */
export async function updatePreferences(
  db: Database,
  token: string | undefined,
  input: UpdateCustomerPreferencesInput,
  now: number,
): Promise<CustomerAccountDto> {
  const row = await requireActive(db, token, now);
  const customerId = row.guest.customerId;
  if (customerId === null) throw errors.forbidden('Verify your phone number to see your account');
  const tdb = new TenantDb(db, row.guest.tenantId);
  await repo
    .setPreferences(tdb, customerId, {
      ...(input.prefersVeg !== undefined ? { prefersVeg: input.prefersVeg } : {}),
      ...(input.marketingOptIn !== undefined
        ? { marketingOptIn: input.marketingOptIn, marketingAt: now }
        : {}),
    })
    .run();
  return account(db, token, now);
}

/** "Not my number": the guest's place is no longer linked (the customer record stays). */
export async function removePhone(deps: OtpDeps, token: string | undefined) {
  const row = await requireActive(deps.db, token, deps.now);
  const tdb = new TenantDb(deps.db, row.guest.tenantId);
  await runBatch(deps.db, [
    repo.linkGuest(tdb, row.guest.id, null),
    guestEvent(tdb, row, 'dining.guest_updated', deps.now),
  ]);
  return guestState(deps.db, token, deps.now);
}
