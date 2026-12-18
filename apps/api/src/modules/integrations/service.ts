import {
  canRequestAgain,
  INTEGRATION_PROVIDER_LABELS,
  type IntegrationDetailDto,
  type IntegrationDto,
  type IntegrationProvider,
  type IntegrationSecretDto,
  type ItemMappingInput,
  type ProviderDto,
  type RequestIntegration,
} from '@dinegrid/shared';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch, type Database } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import type { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { base64UrlEncode, randomBytes, randomToken } from '../../lib/crypto';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import { open, seal, secretBoxKey } from '../../lib/secret-box';
import { authorize } from '../../middleware/permissions';
import { auditEntry, type AuditActor } from '../audit/service';
import { getBranch } from '../branches/service';
import { matchLines } from '../orders/platform';
import { providerEnabled, providers } from './admin';
import * as repo from './repo';

/**
 * A restaurant's order aggregator connections (D-216), owner and restaurant manager only
 * (`integration.manage`). The signing secret is encrypted with the server's
 * `PAYMENT_CREDENTIALS_KEY`, bound to the connection, shown once when issued and never
 * again: the screen shows its last 4 characters.
 */

export type IntegrationEnv = { PAYMENT_CREDENTIALS_KEY?: string | undefined };

export const secretContext = (tenantId: string, id: string) => `integration:${tenantId}:${id}`;

export function webhookUrl(origin: string, token: string): string {
  return `${origin}/api/v1/webhooks/orders/${token}`;
}

/** Opens a connection's secret; null when it is not connected or cannot be read. */
export async function signingSecret(
  env: IntegrationEnv,
  row: repo.IntegrationRow,
): Promise<string | null> {
  if (row.secretEnc === null) return null;
  const key = await secretBoxKey(env.PAYMENT_CREDENTIALS_KEY);
  if (!key) return null;
  return open(key, secretContext(row.tenantId, row.id), row.secretEnc);
}

type Listed = Awaited<ReturnType<typeof repo.listIntegrations>>[number];

export async function dtosOf(
  tdb: TenantDb,
  rows: Listed[],
  origin: string,
  enabled: Map<string, boolean>,
): Promise<IntegrationDto[]> {
  const counts = await repo.usage(
    tdb,
    rows.map((r) => r.integration.id),
  );
  const n = (list: { id: string | null; n: number }[], id: string, extra?: (r: never) => boolean) =>
    list
      .filter((r) => r.id === id && (extra ? extra(r as never) : true))
      .reduce((sum, r) => sum + Number(r.n), 0);
  return rows.map(({ integration: i, branchName }) => {
    const connected = i.secretEnc !== null && i.status === 'approved';
    return {
      id: i.id,
      provider: i.provider,
      branch: { id: i.branchId, name: branchName },
      externalStoreId: i.externalStoreId,
      partnerName: i.partnerName,
      status: i.status,
      connected,
      providerEnabled: enabled.get(i.provider) === true,
      webhookUrl: i.secretEnc !== null ? webhookUrl(origin, i.webhookToken) : null,
      secretHint: i.secretHint ? `••••${i.secretHint}` : null,
      callbackUrl: i.callbackUrl,
      requestNote: i.requestNote,
      decisionNote: i.decisionNote,
      requestedAt: i.requestedAt,
      decidedAt: i.decidedAt,
      connectedAt: i.connectedAt,
      lastEventAt: i.lastEventAt,
      lastOrderAt: i.lastOrderAt,
      lastErrorAt: i.lastErrorAt,
      lastError: i.lastError,
      usage: {
        orders: n(counts.orders, i.id),
        accepted: n(counts.deliveries, i.id, (r: { outcome: string }) => r.outcome === 'accepted'),
        duplicates: n(
          counts.deliveries,
          i.id,
          (r: { outcome: string }) => r.outcome === 'duplicate',
        ),
        rejected: n(counts.deliveries, i.id, (r: { outcome: string }) => r.outcome === 'rejected'),
        callbacksPending: n(
          counts.callbacks,
          i.id,
          (r: { state: string }) => r.state === 'pending',
        ),
        callbacksFailed: n(counts.callbacks, i.id, (r: { state: string }) => r.state === 'failed'),
      },
      version: i.version,
    };
  });
}

async function enabledMap(db: Database) {
  return new Map((await providers(db)).map((p) => [p.code, p.enabled]));
}

export async function detailOf(
  tdb: TenantDb,
  id: string,
  origin: string,
): Promise<IntegrationDetailDto> {
  const row = isUuid(id) ? await repo.findIntegration(tdb, id) : undefined;
  if (!row) throw errors.notFound('Integration');
  const [dto] = await dtosOf(tdb, [row], origin, await enabledMap(tdb.db));
  const [history, deliveries, mappings, unmatched] = await Promise.all([
    repo.history(tdb, id),
    repo.deliveries(tdb, id),
    repo.mappings(tdb, id),
    repo.unmatched(tdb, id),
  ]);
  return {
    ...(dto as IntegrationDto),
    history: history.map((h) => ({
      kind: h.event.kind,
      note: h.event.note,
      by: h.event.actorUserId ? (h.by ?? 'Former member') : null,
      at: h.event.createdAt,
    })),
    deliveries: deliveries.map((d) => ({
      id: d.delivery.id,
      deliveryId: d.delivery.deliveryId,
      event: d.delivery.event,
      externalOrderId: d.delivery.externalOrderId,
      outcome: d.delivery.outcome,
      error: d.delivery.error,
      orderId: d.delivery.orderId,
      orderNumber: d.number ?? null,
      attempts: d.delivery.attempts,
      receivedAt: d.delivery.receivedAt,
    })),
    mappings: mappings.map((m) => ({
      platformItemRef: m.mapping.platformItemRef,
      itemId: m.mapping.menuItemId,
      variantId: m.mapping.variantId,
      itemName: m.itemName,
      variantName: m.variantName,
    })),
    unmatched: unmatched.map((u) => ({
      platformItemRef: u.platformItemRef,
      name: u.name,
      times: Number(u.times),
    })),
  };
}

export async function view(
  tdb: TenantDb,
  ctx: TenantContext,
  env: IntegrationEnv,
  origin: string,
): Promise<{ providers: ProviderDto[]; integrations: IntegrationDto[]; canStoreSecrets: boolean }> {
  authorize(ctx, 'integration.manage');
  const list = await providers(tdb.db);
  const rows = await repo.listIntegrations(tdb);
  return {
    providers: list,
    integrations: await dtosOf(tdb, rows, origin, new Map(list.map((p) => [p.code, p.enabled]))),
    canStoreSecrets: (await secretBoxKey(env.PAYMENT_CREDENTIALS_KEY)) !== null,
  };
}

export async function detail(tdb: TenantDb, ctx: TenantContext, id: string, origin: string) {
  authorize(ctx, 'integration.manage');
  return detailOf(tdb, id, origin);
}

function audit(
  tdb: TenantDb,
  actor: AuditActor,
  action:
    | 'integration.requested'
    | 'integration.connected'
    | 'integration.secret_rotated'
    | 'integration.disconnected'
    | 'integration.callback_set'
    | 'integration.mapping_set'
    | 'integration.mapping_removed',
  id: string,
  data: Record<string, unknown>,
  now: number,
) {
  return auditEntry(
    tdb.db,
    actor,
    { tenantId: tdb.tenantId, action, entityType: 'integration', entityId: id, data },
    now,
  );
}

/** Asks the Super Admin to turn on a provider for one outlet (or asks again). */
export async function request(
  tdb: TenantDb,
  ctx: TenantContext,
  input: RequestIntegration,
  now: number,
  actor: AuditActor,
  origin: string,
): Promise<IntegrationDetailDto> {
  authorize(ctx, 'integration.manage');
  const userId = actor.userId;
  if (!userId) throw errors.forbidden();
  const branch = await getBranch(tdb, input.branchId);
  if (branch.status !== 'active') throw errors.conflict('Restore the outlet first');
  if (!(await providerEnabled(tdb.db, input.provider))) {
    throw errors.conflict(
      `${INTEGRATION_PROVIDER_LABELS[input.provider]} connections are not offered yet. DineGrid support turns them on.`,
    );
  }
  const existing = await repo.findByOutlet(tdb, input.branchId, input.provider);
  const fields = {
    externalStoreId: input.externalStoreId,
    partnerName: input.partnerName,
    requestNote: input.note,
    requestedByUserId: userId,
    requestedAt: now,
    updatedAt: now,
  };
  let id: string;
  try {
    if (existing) {
      if (!canRequestAgain(existing.status)) {
        throw errors.conflict('This outlet already has this connection; see its status below');
      }
      id = existing.id;
      await runBatch(tdb.db, [
        batchAssertion(
          tdb.db,
          'integration_status',
          repo.isInStatusSql(tdb, id, [existing.status]),
        ),
        repo.updateIntegration(
          tdb,
          id,
          {
            ...fields,
            status: 'requested',
            decisionNote: null,
            decidedAt: null,
            decidedByUserId: null,
          },
          [existing.status],
        ),
        repo.insertEvent(tdb, id, 'requested', input.note, userId, now),
        audit(
          tdb,
          actor,
          'integration.requested',
          id,
          { provider: input.provider, again: true },
          now,
        ),
      ]);
    } else {
      id = newId();
      await runBatch(tdb.db, [
        repo.insertIntegration(tdb, {
          id,
          branchId: input.branchId,
          provider: input.provider,
          ...fields,
          status: 'requested',
          decisionNote: null,
          decidedByUserId: null,
          decidedAt: null,
          webhookToken: randomToken(32),
          secretEnc: null,
          secretHint: null,
          connectedAt: null,
          callbackUrl: null,
          lastEventAt: null,
          lastOrderAt: null,
          lastErrorAt: null,
          lastError: null,
          version: 1,
        }),
        repo.insertEvent(tdb, id, 'requested', input.note, userId, now),
        audit(
          tdb,
          actor,
          'integration.requested',
          id,
          { provider: input.provider, branchId: input.branchId },
          now,
        ),
      ]);
    }
  } catch (error) {
    if (isBatchAssertionFailure(error)) throw errors.conflict('The connection changed meanwhile');
    if (isUniqueViolation(error, 'tenant_integrations.provider')) {
      throw errors.conflict('This outlet already has this connection; see its status below');
    }
    throw error;
  }
  return detailOf(tdb, id, origin);
}

async function approvedRow(tdb: TenantDb, ctx: TenantContext, id: string) {
  authorize(ctx, 'integration.manage');
  const row = isUuid(id) ? await repo.findIntegration(tdb, id) : undefined;
  if (!row) throw errors.notFound('Integration');
  return row.integration;
}

/** A new random signing secret: `dgs_` and 43 characters. */
function newSecret(): string {
  return `dgs_${base64UrlEncode(randomBytes(32))}`;
}

/**
 * Issues the signing secret (`connect`) or a new one (`rotate`): only for an approved
 * connection whose provider is on. The secret is returned this once.
 */
export async function issueSecret(
  tdb: TenantDb,
  ctx: TenantContext,
  env: IntegrationEnv,
  id: string,
  mode: 'connect' | 'rotate',
  now: number,
  actor: AuditActor,
  origin: string,
): Promise<IntegrationSecretDto> {
  const row = await approvedRow(tdb, ctx, id);
  if (row.status !== 'approved') {
    throw errors.conflict('DineGrid support has to approve this connection first');
  }
  if (!(await providerEnabled(tdb.db, row.provider))) {
    throw errors.conflict(
      `${INTEGRATION_PROVIDER_LABELS[row.provider]} connections are turned off for now`,
    );
  }
  if (mode === 'connect' && row.secretEnc !== null) {
    throw errors.conflict('Already connected. Make a new secret to replace the old one.');
  }
  if (mode === 'rotate' && row.secretEnc === null) throw errors.conflict('Connect it first');
  const key = await secretBoxKey(env.PAYMENT_CREDENTIALS_KEY);
  if (!key) {
    throw errors.serviceUnavailable(
      'This server cannot store connection secrets yet: its PAYMENT_CREDENTIALS_KEY secret is not set.',
    );
  }
  const secret = newSecret();
  const sealed = await seal(key, secretContext(tdb.tenantId, id), secret);
  try {
    await runBatch(tdb.db, [
      batchAssertion(
        tdb.db,
        'integration_status',
        repo.isInStatusSql(tdb, id, ['approved'], mode === 'rotate'),
      ),
      repo.updateIntegration(
        tdb,
        id,
        {
          secretEnc: sealed,
          secretHint: secret.slice(-4),
          connectedAt: mode === 'connect' ? now : (row.connectedAt ?? now),
          updatedAt: now,
        },
        ['approved'],
      ),
      repo.insertEvent(
        tdb,
        id,
        mode === 'connect' ? 'connected' : 'secret_rotated',
        null,
        actor.userId,
        now,
      ),
      audit(
        tdb,
        actor,
        mode === 'connect' ? 'integration.connected' : 'integration.secret_rotated',
        id,
        { provider: row.provider },
        now,
      ),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) throw errors.conflict('The connection changed meanwhile');
    throw error;
  }
  return { integration: await detailOf(tdb, id, origin), signingSecret: secret };
}

/** Throws the secret away: deliveries are refused until it is connected again. */
export async function disconnect(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  now: number,
  actor: AuditActor,
  origin: string,
) {
  const row = await approvedRow(tdb, ctx, id);
  if (row.secretEnc === null) throw errors.conflict('This connection is not connected');
  await runBatch(tdb.db, [
    repo.updateIntegration(tdb, id, {
      secretEnc: null,
      secretHint: null,
      connectedAt: null,
      updatedAt: now,
    }),
    repo.insertEvent(tdb, id, 'disconnected', null, actor.userId, now),
    audit(tdb, actor, 'integration.disconnected', id, { provider: row.provider }, now),
  ]);
  return detailOf(tdb, id, origin);
}

export async function setCallback(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  callbackUrl: string | null,
  now: number,
  actor: AuditActor,
  origin: string,
) {
  const row = await approvedRow(tdb, ctx, id);
  if (row.status === 'rejected' || row.status === 'revoked') {
    throw errors.conflict('Request this connection again first');
  }
  await runBatch(tdb.db, [
    repo.updateIntegration(tdb, id, { callbackUrl, updatedAt: now }),
    repo.insertEvent(tdb, id, 'callback_set', callbackUrl ? 'Set' : 'Removed', actor.userId, now),
    audit(tdb, actor, 'integration.callback_set', id, { set: callbackUrl !== null }, now),
  ]);
  return detailOf(tdb, id, origin);
}

export async function setMapping(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  input: ItemMappingInput,
  now: number,
  actor: AuditActor,
  origin: string,
) {
  await approvedRow(tdb, ctx, id);
  const userId = actor.userId;
  if (!userId) throw errors.forbidden();
  await matchLines(tdb, [
    {
      itemId: input.itemId,
      variantId: input.variantId,
      name: input.platformItemRef,
      quantity: 1,
      unitPriceMinor: 0,
      modifiers: [],
    } as unknown as Parameters<typeof matchLines>[1][number],
  ]);
  await runBatch(tdb.db, [
    repo.upsertMapping(
      tdb,
      {
        integrationId: id,
        platformItemRef: input.platformItemRef,
        menuItemId: input.itemId,
        variantId: input.variantId,
      },
      userId,
      now,
    ),
    audit(
      tdb,
      actor,
      'integration.mapping_set',
      id,
      { ref: input.platformItemRef, itemId: input.itemId },
      now,
    ),
  ]);
  return detailOf(tdb, id, origin);
}

export async function removeMapping(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  ref: string,
  now: number,
  actor: AuditActor,
  origin: string,
) {
  await approvedRow(tdb, ctx, id);
  await runBatch(tdb.db, [
    repo.deleteMapping(tdb, id, ref),
    audit(tdb, actor, 'integration.mapping_removed', id, { ref }, now),
  ]);
  return detailOf(tdb, id, origin);
}

export type { IntegrationProvider };
