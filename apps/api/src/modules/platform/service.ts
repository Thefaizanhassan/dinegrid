import {
  TENANT_TRANSITIONS,
  type PlatformTenantDetailDto,
  type PlatformTenantDto,
  type TenantTransition,
} from '@dinegrid/shared';
import type { Database } from '../../db/client';
import type { Tenant } from '../../db/schema';
import { errors } from '../../lib/errors';
import { isUuid } from '../../lib/id';
import { auditEntryIf, type AuditActor } from '../audit/service';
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

function toDto(t: Tenant, owner: { name: string; email: string } | undefined): PlatformTenantDto {
  return {
    id: t.id,
    slug: t.slug,
    name: t.name,
    status: t.status,
    ownerName: owner?.name ?? null,
    ownerEmail: owner?.email ?? null,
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
  const [owners, counts] = await Promise.all([
    repo.ownersOf(db, [tenant.id]),
    repo.tenantCounts(db, tenant.id),
  ]);
  return { ...toDto(tenant, owners.get(tenant.id)), ...counts };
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
