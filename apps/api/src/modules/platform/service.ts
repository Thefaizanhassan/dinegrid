import {
  TENANT_TRANSITIONS,
  type SetSubscriptionInput,
  type PlatformTenantDetailDto,
  type PlatformTenantDto,
  type TenantTransition,
} from '@dinegrid/shared';
import type { Database } from '../../db/client';
import type { Tenant } from '../../db/schema';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import { auditEntryIf, changes, type AuditActor } from '../audit/service';
import { TenantDb } from '../../db/tenant';
import { auditEntry } from '../audit/service';
import { orderForPlatform } from '../orders/service';
import { findPlanByCode } from '../plans/repo';
import * as subscriptionRepo from '../subscriptions/repo';
import { subscriptionView } from '../subscriptions/service';
import { planPrices } from '../subscriptions/overrides';
import * as repo from './repo';

/** D1 refuses LIKE patterns over 50 bytes. */
const MAX_LIKE_PATTERN_BYTES = 50;

/** `%text%` with LIKE wildcards in the text escaped. */
export function containsPattern(text: string): string {
  const pattern = `%${text.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
  if (new TextEncoder().encode(pattern).byteLength > MAX_LIKE_PATTERN_BYTES) {
    throw errors.validation([{ path: 'q', message: 'Search text is too long' }]);
  }
  return pattern;
}

function toDto(
  t: Tenant,
  owner: { name: string; email: string; phone: string | null } | undefined,
): PlatformTenantDto {
  return {
    id: t.id,
    slug: t.slug,
    name: t.name,
    status: t.status,
    ownerName: owner?.name ?? null,
    ownerEmail: owner?.email ?? null,
    ownerPhone: owner?.phone ?? null,
    clearedAt: t.clearedAt,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

export async function listTenants(
  db: Database,
  query: {
    status?: Tenant['status'] | undefined;
    q?: string | undefined;
    cursor?: string | undefined;
    limit: number;
  },
) {
  const rows = await repo.listTenants(db, {
    limit: query.limit,
    ...(query.status ? { status: query.status } : {}),
    ...(query.cursor ? { cursor: query.cursor } : {}),
    ...(query.q ? { likePattern: containsPattern(query.q) } : {}),
  });
  const page = rows.slice(0, query.limit);
  const owners = await repo.ownersOf(
    db,
    page.map((t) => t.id),
  );
  return {
    tenants: page.map((t) => toDto(t, owners.get(t.id))),
    nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function getTenant(db: Database, id: string): Promise<PlatformTenantDetailDto> {
  const tenant = isUuid(id) ? await repo.findTenant(db, id) : undefined;
  if (!tenant) throw errors.notFound('Restaurant');
  const [owners, counts, members, outlets] = await Promise.all([
    repo.ownersOf(db, [tenant.id]),
    repo.tenantCounts(db, tenant.id),
    repo.membersOf(db, tenant.id),
    repo.outletsOf(db, tenant.id),
  ]);
  return {
    ...toDto(tenant, owners.get(tenant.id)),
    ...counts,
    members,
    outlets: outlets.map(({ deletionStartedAt, ...o }) => ({
      ...o,
      deleting: deletionStartedAt !== null,
    })),
  };
}

const AUDIT_ACTION = {
  approve: 'tenant.approved',
  suspend: 'tenant.suspended',
  reactivate: 'tenant.reactivated',
} as const;

/**
 * Approves, suspends or reactivates a restaurant. The update is guarded by the current
 * status and the audit entry is written only if the update happened, so two admins acting
 * at once cannot both succeed or leave a false entry.
 */
export async function transitionTenant(
  db: Database,
  id: string,
  transition: TenantTransition,
  actor: AuditActor,
  now: number,
  data: Record<string, unknown> = {},
) {
  const tenant = isUuid(id) ? await repo.findTenant(db, id) : undefined;
  if (!tenant) throw errors.notFound('Restaurant');
  const rule = TENANT_TRANSITIONS[transition];
  if (!(rule.from as readonly string[]).includes(tenant.status)) {
    throw errors.conflict(
      `A ${tenant.status} restaurant cannot be ${AUDIT_ACTION[transition].split('.')[1]}`,
    );
  }

  const [update] = await db.batch([
    repo.setTenantStatus(db, id, tenant.status, rule.to, now),
    auditEntryIf(
      db,
      actor,
      {
        tenantId: id,
        action: AUDIT_ACTION[transition],
        entityType: 'tenant',
        entityId: id,
        data: { from: tenant.status, to: rule.to, ...data },
      },
      now,
      repo.tenantChangedTo(id, rule.to, now),
    ),
  ]);

  if (update.meta.changes !== 1) {
    throw errors.conflict('The restaurant was changed by someone else; reload and try again');
  }
  return getTenant(db, id);
}

const TEN_YEARS_MS = 10 * 366 * 86_400_000;

export async function getTenantSubscription(db: Database, tenantId: string, now: number) {
  const tenant = isUuid(tenantId) ? await repo.findTenant(db, tenantId) : undefined;
  if (!tenant) throw errors.notFound('Restaurant');
  const tdb = new TenantDb(db, tenant.id);
  const [view, prices] = await Promise.all([
    subscriptionView(tdb, now, tenant.status),
    planPrices(tdb, now),
  ]);
  return { ...view, planPrices: prices };
}

/**
 * Sets a restaurant's plan and dates, e.g. after an offline payment or to extend a trial.
 * Until online payments (Phase 4) this is the only way a subscription becomes `active`;
 * the browser can never mark one as paid.
 */
/** One order of a restaurant, for the platform activity log. */
export async function tenantOrder(db: Database, tenantId: string, orderId: string) {
  const tenant = isUuid(tenantId) ? await repo.findTenant(db, tenantId) : undefined;
  if (!tenant) throw errors.notFound('Restaurant');
  return orderForPlatform(new TenantDb(db, tenant.id), orderId);
}

export async function setTenantSubscription(
  db: Database,
  tenantId: string,
  input: SetSubscriptionInput,
  actor: AuditActor,
  now: number,
) {
  const tenant = isUuid(tenantId) ? await repo.findTenant(db, tenantId) : undefined;
  if (!tenant) throw errors.notFound('Restaurant');
  const plan = await findPlanByCode(db, input.planCode);
  if (!plan) throw errors.validation([{ path: 'planCode', message: 'Unknown plan' }]);
  const endField = input.status === 'trialing' ? 'trialEndsAt' : 'currentPeriodEnd';
  const end = input.status === 'trialing' ? input.trialEndsAt : input.currentPeriodEnd;
  if (end > now + TEN_YEARS_MS) {
    throw errors.validation([{ path: endField, message: 'Must be within ten years' }]);
  }

  const tdb = new TenantDb(db, tenant.id);
  const current = await subscriptionRepo.findCurrent(tdb);
  const values = {
    planId: plan.id,
    status: input.status,
    billingPeriod: input.status === 'active' ? input.billingPeriod : null,
    trialEndsAt:
      input.status === 'trialing' ? input.trialEndsAt : (current?.subscription.trialEndsAt ?? null),
    currentPeriodEnd: input.status === 'active' ? input.currentPeriodEnd : null,
    updatedAt: now,
  };
  const before = current ? { ...current.subscription, plan: current.plan.code } : undefined;
  const subscriptionId = current?.subscription.id ?? newId();
  await db.batch([
    current
      ? subscriptionRepo.updateSubscription(tdb, values)
      : subscriptionRepo.insertSubscription(tdb, { id: subscriptionId, ...values, createdAt: now }),
    auditEntry(
      db,
      actor,
      {
        tenantId: tenant.id,
        action: 'subscription.changed',
        entityType: 'subscription',
        entityId: subscriptionId,
        data: {
          changes: changes(before ?? {}, { ...values, plan: plan.code }, ['updatedAt', 'planId']),
          ...(input.note ? { note: input.note } : {}),
        },
      },
      now,
    ),
  ]);
  return getTenantSubscription(db, tenant.id, now);
}
