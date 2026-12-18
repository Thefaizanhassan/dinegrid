import {
  DELIVERY_ID_PATTERN,
  DELIVERY_PAYLOAD_KEEP_BYTES,
  INTEGRATION_PROVIDER_LABELS,
  integrationWebhookSchema,
  signedPayload,
  WEBHOOK_TOLERANCE_SECONDS,
  type IntegrationWebhook,
} from '@dinegrid/shared';
import { eq } from 'drizzle-orm';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch, type Database } from '../../db/client';
import { integrationProviders, tenantIntegrations, tenants } from '../../db/schema';
import { TenantDb } from '../../db/tenant';
import { hmacSha256Matches } from '../../lib/crypto';
import { AppError, errors } from '../../lib/errors';
import { log } from '../../lib/log';
import type { AuditActor } from '../audit/service';
import { cancelPlatformOrder, recordPlatformOrder } from '../orders/platform';
import * as ordersRepo from '../orders/repo';
import * as subscriptions from '../subscriptions/service';
import * as repo from './repo';
import { signingSecret, type IntegrationEnv } from './service';

/**
 * Orders sent by an authorised integration partner (D-216) to
 * `POST /api/v1/webhooks/orders/:token`. No session: the proof is the HMAC-SHA256 of
 * `<timestamp>.<body>` made with the connection's signing secret, sent as
 * `X-DineGrid-Signature: v1=<hex>`, with `X-DineGrid-Timestamp` (Unix seconds, within 5
 * minutes) and `X-DineGrid-Delivery` (the partner's id for this delivery, handled once).
 *
 * After the signature is checked every delivery is recorded with its outcome and body.
 * An order arrives `placed`: staff accept or turn it down as they do any order, and it
 * goes to the kitchen when accepted. The same platform order sent twice, or typed in by
 * staff as well, gives back the order already recorded.
 */

export type DeliveryHeaders = {
  timestamp: string | undefined;
  signature: string | undefined;
  deliveryId: string | undefined;
};

export type IntakeResult = {
  outcome: 'accepted' | 'duplicate';
  orderId: string;
  number: number | null;
  replayed: boolean;
};

const keep = (body: string) => {
  const bytes = new TextEncoder().encode(body);
  return bytes.byteLength <= DELIVERY_PAYLOAD_KEEP_BYTES
    ? body
    : new TextDecoder().decode(bytes.slice(0, DELIVERY_PAYLOAD_KEEP_BYTES - 16)) + '…(cut)';
};

/** Why a delivery was refused, as recorded and as answered. */
function refusal(error: unknown): { message: string; error: AppError } {
  if (error instanceof AppError) {
    const fields = (error.details as { fields?: { path: string; message: string }[] } | undefined)
      ?.fields;
    const detail = fields?.length
      ? `: ${fields.map((f) => `${f.path} ${f.message}`).join('; ')}`
      : '';
    return { message: `${error.message}${detail}`.slice(0, 300), error };
  }
  throw error;
}

export async function receiveDelivery(
  db: Database,
  token: string,
  body: string,
  headers: DeliveryHeaders,
  now: number,
  env: IntegrationEnv,
  actor: AuditActor,
): Promise<IntakeResult> {
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) throw errors.notFound('Webhook');
  // The one lookup not scoped to a restaurant: the token says which connection it is.
  const found = await db
    .select({
      integration: tenantIntegrations,
      tenantStatus: tenants.status,
      providerEnabled: integrationProviders.enabled,
    })
    .from(tenantIntegrations)
    .innerJoin(tenants, eq(tenants.id, tenantIntegrations.tenantId))
    .innerJoin(integrationProviders, eq(integrationProviders.code, tenantIntegrations.provider))
    .where(eq(tenantIntegrations.webhookToken, token))
    .get();
  if (!found) throw errors.notFound('Webhook');
  const row = found.integration;
  const secret = await signingSecret(env, row);
  if (secret === null) throw errors.forbidden('This connection is not connected');

  const ts = headers.timestamp ?? '';
  const signature = (headers.signature ?? '').replace(/^v1=/, '');
  if (!/^\d{9,11}$/.test(ts) || Math.abs(now / 1000 - Number(ts)) > WEBHOOK_TOLERANCE_SECONDS) {
    throw errors.unauthenticated('Missing or stale timestamp');
  }
  if (!(await hmacSha256Matches(secret, signedPayload(ts, body), signature))) {
    log('warn', 'integration.bad_signature', { tenantId: row.tenantId, integrationId: row.id });
    throw errors.unauthenticated('Invalid signature');
  }
  const deliveryId = headers.deliveryId ?? '';
  if (!DELIVERY_ID_PATTERN.test(deliveryId)) {
    throw errors.badRequest('X-DineGrid-Delivery must be 1–64 letters, digits or - _ . :');
  }

  const tdb = new TenantDb(db, row.tenantId);
  const previous = await repo.findDelivery(tdb, row.id, deliveryId);
  if (previous && previous.delivery.outcome !== 'rejected' && previous.delivery.orderId) {
    return {
      outcome: previous.delivery.outcome === 'accepted' ? 'accepted' : 'duplicate',
      orderId: previous.delivery.orderId,
      number: previous.number ?? null,
      replayed: true,
    };
  }

  let event: IntegrationWebhook | null = null;
  const record = (
    outcome: 'accepted' | 'duplicate' | 'rejected',
    orderId: string | null,
    error: string | null,
  ) =>
    repo.recordDelivery(
      tdb,
      {
        integrationId: row.id,
        deliveryId,
        event: event?.event ?? null,
        externalOrderId:
          event === null
            ? null
            : event.event === 'order.created'
              ? event.order.externalOrderId
              : event.externalOrderId,
        outcome,
        error,
        orderId,
        payload: keep(body),
      },
      now,
    );
  const reject = async (error: unknown): Promise<never> => {
    const { message, error: appError } = refusal(error);
    await runBatch(db, [
      record('rejected', null, message),
      repo.touch(tdb, row.id, now, { error: message }),
    ]);
    throw appError;
  };

  try {
    if (!found.providerEnabled) {
      throw errors.forbidden(
        `${INTEGRATION_PROVIDER_LABELS[row.provider]} connections are turned off`,
      );
    }
    if (row.status !== 'approved') throw errors.forbidden(`This connection is ${row.status}`);
    if (found.tenantStatus !== 'active') throw errors.forbidden('This restaurant is not active');
    const ent = await subscriptions.entitlements(tdb, now, found.tenantStatus);
    if (!ent.usable || !ent.plan) throw errors.subscriptionInactive(ent.status);
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      throw errors.badRequest('The body is not JSON');
    }
    const parsed = integrationWebhookSchema.safeParse(json);
    if (!parsed.success) {
      throw errors.validation(
        parsed.error.issues
          .slice(0, 10)
          .map((i) => ({ path: i.path.join('.'), message: i.message })),
        'The order is not in the expected shape',
      );
    }
    event = parsed.data;
  } catch (error) {
    return reject(error);
  }

  const platformName = INTEGRATION_PROVIDER_LABELS[row.provider];
  // Still approved, connected and on when the order is written (it may change meanwhile).
  const stillActive = batchAssertion(db, 'integration_active', repo.isActiveSql(tdb, row.id));

  if (event.event === 'order.cancelled') {
    const existing = await ordersRepo.findExternal(
      tdb,
      row.provider,
      platformName,
      event.externalOrderId,
    );
    if (!existing) return reject(errors.notFound('Order'));
    const current = await ordersRepo.findOrder(tdb, existing.id);
    if (current?.order.status === 'cancelled' || current?.order.status === 'rejected') {
      await runBatch(db, [
        record('duplicate', existing.id, null),
        repo.touch(tdb, row.id, now, {}),
      ]);
      return {
        outcome: 'duplicate',
        orderId: existing.id,
        number: existing.number,
        replayed: false,
      };
    }
    try {
      await cancelPlatformOrder(tdb, null, existing.id, { reason: event.reason }, now, actor, {
        notifyPlatform: false,
      });
    } catch (error) {
      return reject(error);
    }
    await runBatch(db, [record('accepted', existing.id, null), repo.touch(tdb, row.id, now, {})]);
    return { outcome: 'accepted', orderId: existing.id, number: existing.number, replayed: false };
  }

  // Items the restaurant has mapped to a dish arrive as that dish.
  const order = event.order;
  const refs = order.lines.flatMap((l) =>
    !l.itemId && l.platformItemRef ? [l.platformItemRef] : [],
  );
  const mapped = new Map(
    (await repo.mappingsFor(tdb, row.id, refs)).map((m) => [m.platformItemRef, m]),
  );
  const lines = order.lines.map((l) => {
    const m = !l.itemId && l.platformItemRef ? mapped.get(l.platformItemRef) : undefined;
    return m ? { ...l, itemId: m.menuItemId, variantId: m.variantId } : l;
  });

  try {
    const recorded = await recordPlatformOrder(
      tdb,
      {
        branchId: row.branchId,
        source: row.provider,
        platformName,
        capture: 'integration',
        body: { ...order, lines },
        staffNote: null,
        takenByUserId: null,
        integrationId: row.id,
      },
      now,
      actor,
      (orderId) => [
        stillActive,
        record('accepted', orderId, null),
        repo.touch(tdb, row.id, now, { order: true }),
      ],
    );
    if (recorded.duplicate) {
      await runBatch(db, [
        record('duplicate', recorded.orderId, null),
        repo.touch(tdb, row.id, now, {}),
      ]);
      return {
        outcome: 'duplicate',
        orderId: recorded.orderId,
        number: recorded.number,
        replayed: false,
      };
    }
    return {
      outcome: 'accepted',
      orderId: recorded.orderId,
      number: recorded.number,
      replayed: false,
    };
  } catch (error) {
    if (isBatchAssertionFailure(error)) {
      return reject(errors.forbidden('This connection was turned off while the order arrived'));
    }
    return reject(error);
  }
}
