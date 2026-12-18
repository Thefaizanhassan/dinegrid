import {
  INTEGRATION_PROVIDER_LABELS,
  INTEGRATION_TRANSITIONS,
  type AdminIntegrationDto,
  type IntegrationDecision,
  type IntegrationDetailDto,
  type IntegrationProvider,
  type IntegrationStatus,
  type ProviderDto,
} from '@dinegrid/shared';
import { desc, eq } from 'drizzle-orm';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch, type Database } from '../../db/client';
import { integrationProviders, tenantIntegrations, tenants } from '../../db/schema';
import { TenantDb } from '../../db/tenant';
import { errors } from '../../lib/errors';
import { isUuid } from '../../lib/id';
import { auditEntry, type AuditActor } from '../audit/service';
import * as repo from './repo';
import { detailOf, dtosOf } from './service';

/**
 * The Super Admin's side of order aggregator integrations (D-216): providers turned on or
 * off for everyone, and every restaurant's connections. Platform-wide reads; each change
 * to a connection goes through that restaurant's TenantDb.
 */

export async function providers(db: Database): Promise<ProviderDto[]> {
  const rows = await db
    .select()
    .from(integrationProviders)
    .orderBy(integrationProviders.name)
    .all();
  return rows.map((p) => ({
    code: p.code,
    name: p.name,
    enabled: p.enabled,
    note: p.note,
    updatedAt: p.updatedAt,
  }));
}

export async function providerEnabled(db: Database, code: IntegrationProvider): Promise<boolean> {
  const row = await db
    .select({ enabled: integrationProviders.enabled })
    .from(integrationProviders)
    .where(eq(integrationProviders.code, code))
    .get();
  return row?.enabled === true;
}

export async function setProvider(
  db: Database,
  code: string,
  input: { enabled: boolean; note: string | null },
  now: number,
  actor: AuditActor,
): Promise<ProviderDto[]> {
  if (!(code in INTEGRATION_PROVIDER_LABELS)) throw errors.notFound('Provider');
  await runBatch(db, [
    db
      .update(integrationProviders)
      .set({
        enabled: input.enabled,
        note: input.note,
        updatedAt: now,
        updatedByUserId: actor.userId,
      })
      .where(eq(integrationProviders.code, code as IntegrationProvider)),
    auditEntry(
      db,
      actor,
      {
        tenantId: null,
        action: 'integration.provider_set',
        entityType: 'integration',
        entityId: code,
        data: { enabled: input.enabled, note: input.note },
      },
      now,
    ),
  ]);
  return providers(db);
}

/** The restaurant a connection belongs to (the one lookup not scoped to a restaurant). */
async function ownerOf(db: Database, id: string) {
  if (!isUuid(id)) throw errors.notFound('Integration');
  const row = await db
    .select({ tenantId: tenantIntegrations.tenantId, name: tenants.name, status: tenants.status })
    .from(tenantIntegrations)
    .innerJoin(tenants, eq(tenants.id, tenantIntegrations.tenantId))
    .where(eq(tenantIntegrations.id, id))
    .get();
  if (!row) throw errors.notFound('Integration');
  return row;
}

export async function listAll(
  db: Database,
  origin: string,
  status: IntegrationStatus | null,
): Promise<AdminIntegrationDto[]> {
  const owners = await db
    .selectDistinct({ id: tenants.id, name: tenants.name, status: tenants.status })
    .from(tenantIntegrations)
    .innerJoin(tenants, eq(tenants.id, tenantIntegrations.tenantId))
    .where(status ? eq(tenantIntegrations.status, status) : undefined)
    .orderBy(desc(tenants.name))
    .limit(200)
    .all();
  const enabled = new Map((await providers(db)).map((p) => [p.code, p.enabled]));
  const lists = await Promise.all(
    owners.map(async (t) => {
      const tdb = new TenantDb(db, t.id);
      const rows = (await repo.listIntegrations(tdb)).filter(
        (r) => status === null || r.integration.status === status,
      );
      return (await dtosOf(tdb, rows, origin, enabled)).map((dto) => ({
        ...dto,
        tenant: { id: t.id, name: t.name, status: t.status },
      }));
    }),
  );
  return lists.flat().sort((a, b) => b.requestedAt - a.requestedAt);
}

export async function adminDetail(
  db: Database,
  id: string,
  origin: string,
): Promise<IntegrationDetailDto & AdminIntegrationDto> {
  const owner = await ownerOf(db, id);
  const tdb = new TenantDb(db, owner.tenantId);
  const detail = await detailOf(tdb, id, origin);
  return { ...detail, tenant: { id: owner.tenantId, name: owner.name, status: owner.status } };
}

const EVENT_OF = {
  approve: 'approved',
  reject: 'rejected',
  suspend: 'suspended',
  resume: 'resumed',
  revoke: 'revoked',
} as const;

/**
 * Approves, rejects, suspends, resumes or revokes a connection. Rejecting or revoking it
 * throws its signing secret away, so a revoked connection cannot be resumed by accident.
 */
export async function decide(
  db: Database,
  id: string,
  input: IntegrationDecision,
  now: number,
  actor: AuditActor,
  origin: string,
) {
  const owner = await ownerOf(db, id);
  const tdb = new TenantDb(db, owner.tenantId);
  const row = await repo.findIntegration(tdb, id);
  if (!row) throw errors.notFound('Integration');
  const transition = INTEGRATION_TRANSITIONS[input.action];
  const current = row.integration.status;
  if (!transition.from.includes(current)) {
    throw errors.conflict(`A connection that is ${current} cannot be ${EVENT_OF[input.action]}`);
  }
  const dropSecret = transition.to === 'rejected' || transition.to === 'revoked';
  try {
    await runBatch(db, [
      batchAssertion(db, 'integration_status', repo.isInStatusSql(tdb, id, [current])),
      repo.updateIntegration(
        tdb,
        id,
        {
          status: transition.to,
          decisionNote: input.note,
          decidedAt: now,
          decidedByUserId: actor.userId,
          updatedAt: now,
          ...(dropSecret ? { secretEnc: null, secretHint: null, connectedAt: null } : {}),
        },
        [current],
      ),
      repo.insertEvent(tdb, id, EVENT_OF[input.action], input.note, actor.userId, now),
      auditEntry(
        db,
        actor,
        {
          tenantId: owner.tenantId,
          action: 'integration.decided',
          entityType: 'integration',
          entityId: id,
          data: {
            provider: row.integration.provider,
            branchId: row.integration.branchId,
            from: current,
            to: transition.to,
            note: input.note,
          },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) throw errors.conflict('The connection changed meanwhile');
    throw error;
  }
  return adminDetail(db, id, origin);
}
