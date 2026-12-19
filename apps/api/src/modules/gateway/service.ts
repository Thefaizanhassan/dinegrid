import {
  razorpayMode,
  type GatewayCheckDto,
  type PaymentGatewayDto,
  type PaymentGatewayViewDto,
  type SavePaymentGateway,
} from '@dinegrid/shared';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch } from '../../db/client';
import type { PaymentGatewayAccount } from '../../db/schema';
import type { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { randomToken } from '../../lib/crypto';
import { errors } from '../../lib/errors';
import { log } from '../../lib/log';
import {
  GatewayRejected,
  GatewayUnreachable,
  type GatewayCredentials,
  type GatewayFactory,
  type PaymentGateway,
} from '../../lib/payments/gateway';
import { razorpayGateway } from '../../lib/payments/razorpay';
import { open, seal, secretBoxKey } from '../../lib/secret-box';
import { authorize } from '../../middleware/permissions';
import { auditEntry, type AuditActor } from '../audit/service';
import { planIncludes, requireFeature } from '../subscriptions/service';
import * as repo from './repo';

/**
 * The restaurant's own payment gateway account (Task 4.5, D-016, D-189, D-195). Only the
 * owner (`payment.gateway.manage`) sees or changes it. Secrets are encrypted with the
 * server's `PAYMENT_CREDENTIALS_KEY`, bound to the restaurant, and never sent back: the
 * screen shows the Key Id, the last 4 characters of the key secret and whether a webhook
 * secret is saved.
 *
 * Online payments are a plan feature (`online_payments`: Professional and Enterprise). The
 * server checks it when keys are saved or checked and when a guest starts paying; reading
 * the page and removing the keys stay open, so a restaurant that moves to a plan without it
 * can still see and disconnect its account. Payments already started are always confirmed
 * and their webhooks accepted, whatever the plan: money taken is never left unrecorded.
 */

export type GatewayEnv = {
  PAYMENT_CREDENTIALS_KEY?: string | undefined;
};

/** What a gateway call needs: the server's key and, for tests, a fake gateway. */
export type GatewayDeps = {
  env: GatewayEnv;
  factory: GatewayFactory | undefined;
};

const keyContext = (tenantId: string) => `payment-gateway:${tenantId}:key-secret`;
const webhookContext = (tenantId: string) => `payment-gateway:${tenantId}:webhook-secret`;

export function webhookUrl(origin: string, token: string): string {
  return `${origin}/api/v1/webhooks/razorpay/${token}`;
}

function toDto(
  account: PaymentGatewayAccount,
  updatedByName: string | null,
  origin: string,
  readable: boolean,
): PaymentGatewayDto {
  return {
    provider: account.provider,
    keyId: account.keyId,
    mode: razorpayMode(account.keyId),
    keySecretHint: `••••${account.keySecretHint}`,
    webhookSecretSet: account.webhookSecretEnc !== null,
    enabled: account.enabled,
    webhookUrl: webhookUrl(origin, account.webhookToken),
    version: account.version,
    updatedAt: account.updatedAt,
    updatedBy: { userId: account.updatedByUserId, displayName: updatedByName ?? 'Former member' },
    keysReadable: readable,
  };
}

/**
 * The restaurant's account with its secrets opened, or why it cannot be used. An account
 * turned off is still returned (with `enabled: false`): payments already started there are
 * still confirmed and webhooks still accepted.
 */
export async function usableAccount(
  tdb: TenantDb,
  env: GatewayEnv,
): Promise<
  | { ok: true; account: PaymentGatewayAccount; keySecret: string; webhookSecret: string | null }
  | { ok: false; reason: 'none' | 'no_server_key' | 'unreadable' }
> {
  const row = await repo.findAccount(tdb);
  if (!row) return { ok: false, reason: 'none' };
  const key = await secretBoxKey(env.PAYMENT_CREDENTIALS_KEY);
  if (!key) return { ok: false, reason: 'no_server_key' };
  const account = row.account;
  const keySecret = await open(key, keyContext(tdb.tenantId), account.keySecretEnc);
  const webhookSecret =
    account.webhookSecretEnc === null
      ? null
      : await open(key, webhookContext(tdb.tenantId), account.webhookSecretEnc);
  if (keySecret === null || (account.webhookSecretEnc !== null && webhookSecret === null)) {
    log('error', 'payment_gateway.secrets_unreadable', { tenantId: tdb.tenantId });
    return { ok: false, reason: 'unreadable' };
  }
  return { ok: true, account, keySecret, webhookSecret };
}

export function gatewayWith(deps: GatewayDeps, credentials: GatewayCredentials): PaymentGateway {
  return (deps.factory ?? razorpayGateway)(credentials);
}

export async function gatewayView(
  tdb: TenantDb,
  ctx: TenantContext,
  env: GatewayEnv,
  origin: string,
  now: number,
): Promise<PaymentGatewayViewDto> {
  authorize(ctx, 'payment.gateway.manage');
  const [key, row, inPlan] = await Promise.all([
    secretBoxKey(env.PAYMENT_CREDENTIALS_KEY),
    repo.findAccount(tdb),
    planIncludes(tdb, now, 'online_payments'),
  ]);
  if (!row) return { gateway: null, canStoreKeys: key !== null, inPlan };
  const readable =
    key !== null &&
    (await open(key, keyContext(tdb.tenantId), row.account.keySecretEnc)) !== null &&
    (row.account.webhookSecretEnc === null ||
      (await open(key, webhookContext(tdb.tenantId), row.account.webhookSecretEnc)) !== null);
  return {
    gateway: toDto(row.account, row.updatedByName, origin, readable),
    canStoreKeys: key !== null,
    inPlan,
  };
}

/**
 * Saves the keys. The version read must still be current (409). A secret left out keeps
 * the saved one; the key secret is required the first time and whenever the saved one can
 * no longer be read (the server key changed). Nothing is sent to Razorpay here: "Check
 * keys" does that.
 */
export async function saveGateway(
  tdb: TenantDb,
  ctx: TenantContext,
  env: GatewayEnv,
  origin: string,
  input: SavePaymentGateway,
  now: number,
  actor: AuditActor,
): Promise<PaymentGatewayViewDto> {
  authorize(ctx, 'payment.gateway.manage');
  await requireFeature(tdb, now, 'online_payments');
  const userId = actor.userId;
  if (!userId) throw errors.forbidden();
  const key = await secretBoxKey(env.PAYMENT_CREDENTIALS_KEY);
  if (!key) {
    throw errors.serviceUnavailable(
      'This server cannot store payment keys yet: its PAYMENT_CREDENTIALS_KEY secret is not set.',
    );
  }
  const row = await repo.findAccount(tdb);
  const current = row?.account ?? null;
  if ((current?.version ?? null) !== input.version) throw staleGateway();

  const savedSecret = current
    ? await open(key, keyContext(tdb.tenantId), current.keySecretEnc)
    : null;
  const keySecret = input.keySecret ?? savedSecret;
  if (keySecret === null) {
    throw errors.validation([
      {
        path: 'keySecret',
        message: current ? 'Paste the key secret again' : 'Paste the key secret',
      },
    ]);
  }
  const savedWebhook =
    current?.webhookSecretEnc != null
      ? await open(key, webhookContext(tdb.tenantId), current.webhookSecretEnc)
      : null;
  if (
    current?.webhookSecretEnc != null &&
    savedWebhook === null &&
    input.webhookSecret === undefined &&
    !input.removeWebhookSecret
  ) {
    throw errors.validation([
      { path: 'webhookSecret', message: 'Paste the webhook secret again, or remove it' },
    ]);
  }
  const webhookSecret = input.removeWebhookSecret ? null : (input.webhookSecret ?? savedWebhook);

  const values: repo.AccountValues = {
    provider: 'razorpay',
    keyId: input.keyId,
    keySecretEnc: await seal(key, keyContext(tdb.tenantId), keySecret),
    keySecretHint: keySecret.slice(-4),
    webhookSecretEnc:
      webhookSecret === null ? null : await seal(key, webhookContext(tdb.tenantId), webhookSecret),
    webhookToken: current?.webhookToken ?? randomToken(24),
    enabled: input.enabled,
    updatedAt: now,
    updatedByUserId: userId,
  };
  try {
    await runBatch(tdb.db, [
      batchAssertion(tdb.db, 'gateway_version', repo.accountAtVersionSql(tdb, input.version)),
      repo.saveAccount(tdb, values),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'payment_gateway.updated',
          entityType: 'tenant',
          entityId: tdb.tenantId,
          // What changed, never a secret.
          data: {
            provider: 'razorpay',
            keyId: input.keyId,
            mode: razorpayMode(input.keyId),
            enabled: input.enabled,
            keySecret: input.keySecret === undefined ? 'unchanged' : 'set',
            webhookSecret: input.removeWebhookSecret
              ? 'removed'
              : input.webhookSecret === undefined
                ? 'unchanged'
                : 'set',
          },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) throw staleGateway();
    throw error;
  }
  return gatewayView(tdb, ctx, env, origin, now);
}

/** Removes the keys: guests can no longer pay online. */
export async function removeGateway(
  tdb: TenantDb,
  ctx: TenantContext,
  env: GatewayEnv,
  origin: string,
  version: number,
  now: number,
  actor: AuditActor,
): Promise<PaymentGatewayViewDto> {
  authorize(ctx, 'payment.gateway.manage');
  try {
    await runBatch(tdb.db, [
      batchAssertion(tdb.db, 'gateway_version', repo.accountAtVersionSql(tdb, version)),
      repo.deleteAccount(tdb),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'payment_gateway.removed',
          entityType: 'tenant',
          entityId: tdb.tenantId,
          data: { provider: 'razorpay' },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) throw staleGateway();
    throw error;
  }
  return gatewayView(tdb, ctx, env, origin, now);
}

/** Asks Razorpay whether the saved keys work. */
export async function checkGateway(
  tdb: TenantDb,
  ctx: TenantContext,
  deps: GatewayDeps,
  now: number,
): Promise<GatewayCheckDto> {
  authorize(ctx, 'payment.gateway.manage');
  await requireFeature(tdb, now, 'online_payments');
  const usable = await usableAccount(tdb, deps.env);
  if (!usable.ok) {
    throw errors.conflict(
      usable.reason === 'none'
        ? 'Save the keys first.'
        : usable.reason === 'no_server_key'
          ? 'This server cannot read payment keys: its PAYMENT_CREDENTIALS_KEY secret is not set.'
          : 'The saved keys can no longer be read. Paste the key secret again and save.',
    );
  }
  try {
    const result = await gatewayWith(deps, {
      keyId: usable.account.keyId,
      keySecret: usable.keySecret,
    }).checkCredentials();
    return result === 'ok'
      ? { result: 'ok', message: 'Razorpay accepted the keys.' }
      : {
          result: 'rejected',
          message: 'Razorpay did not accept these keys. Check them in the Razorpay Dashboard.',
        };
  } catch (error) {
    if (error instanceof GatewayRejected) {
      return {
        result: 'rejected',
        message: 'Razorpay did not accept these keys. Check them in the Razorpay Dashboard.',
      };
    }
    if (error instanceof GatewayUnreachable) {
      return {
        result: 'unreachable',
        message: 'Razorpay could not be reached. Try again in a moment.',
      };
    }
    log('error', 'payment_gateway.check_failed', { tenantId: tdb.tenantId, error: String(error) });
    return {
      result: 'unreachable',
      message: 'Razorpay could not check the keys. Try again in a moment.',
    };
  }
}

export { keyContext, webhookContext };

const staleGateway = () =>
  errors.conflict('Someone else changed the payment keys. Check them and save again.');
