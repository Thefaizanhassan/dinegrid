import type { AuditAction, AuditEntityType, AuditLogDto } from '@dinegrid/shared';
import type { SQL } from 'drizzle-orm';
import type { Context } from 'hono';
import type { Database } from '../../db/client';
import type { AppEnv } from '../../env';
import { newId } from '../../lib/id';
import * as repo from './repo';

/** Who is acting, and from where. Built once per request with `auditActor(c)`. */
export type AuditActor = {
  userId: string | null;
  ip: string | null;
  requestId: string | null;
};

export function auditActor(c: Context<AppEnv>, userId?: string | null): AuditActor {
  return {
    userId: userId === undefined ? (c.var.auth?.user.id ?? null) : userId,
    ip: c.req.header('cf-connecting-ip') ?? null,
    requestId: c.var.requestId,
  };
}

export type AuditEvent = {
  tenantId: string | null;
  action: AuditAction;
  entityType: AuditEntityType;
  entityId: string;
  data?: Record<string, unknown>;
};

/**
 * The insert statement for one audit entry. Put it in the same `db.batch([...])` as the
 * change it records, so both are stored or neither is.
 */
export function auditEntry(db: Database, actor: AuditActor, event: AuditEvent, now: number) {
  return repo.insertAuditLog(db, auditRow(actor, event, now));
}

/** Like `auditEntry`, but written only when `condition` holds (see insertAuditLogIf). */
export function auditEntryIf(
  db: Database,
  actor: AuditActor,
  event: AuditEvent,
  now: number,
  condition: SQL,
) {
  return repo.insertAuditLogIf(db, auditRow(actor, event, now), condition);
}

function auditRow(actor: AuditActor, event: AuditEvent, now: number) {
  return {
    id: newId(),
    tenantId: event.tenantId,
    actorUserId: actor.userId,
    action: event.action,
    entityType: event.entityType,
    entityId: event.entityId,
    data: event.data ?? {},
    ip: actor.ip,
    requestId: actor.requestId,
    createdAt: now,
  };
}

/** Fields that differ between two versions of a row: `{ field: { from, to } }`. */
export function changes<T extends Record<string, unknown>>(
  before: T,
  after: Partial<T>,
  ignore: readonly string[] = ['updatedAt'],
): Record<string, { from: unknown; to: unknown }> {
  const diff: Record<string, { from: unknown; to: unknown }> = {};
  for (const [key, to] of Object.entries(after)) {
    if (ignore.includes(key) || to === undefined) continue;
    const from = before[key];
    if (JSON.stringify(from) !== JSON.stringify(to)) diff[key] = { from, to };
  }
  return diff;
}

/**
 * One page of the log with the names its ids stand for. `namesTenantId` limits those
 * lookups to one restaurant; leave it out only on the platform log.
 */
export async function listAuditLogs(
  db: Database,
  filter: repo.AuditFilter,
  namesTenantId?: string,
) {
  const rows = await repo.listAuditLogs(db, filter);
  const page = rows.slice(0, filter.limit);
  const entries: AuditLogDto[] = page.map(({ log, actorName, actorEmail }) => ({
    id: log.id,
    tenantId: log.tenantId,
    actorUserId: log.actorUserId,
    actorName,
    actorEmail,
    action: log.action,
    entityType: log.entityType,
    entityId: log.entityId,
    data: log.data,
    ip: log.ip,
    requestId: log.requestId,
    createdAt: log.createdAt,
  }));
  const names = await repo.auditNames(db, mentionedIds(entries), namesTenantId);
  return {
    entries,
    names,
    nextCursor: rows.length > filter.limit ? (page.at(-1)?.log.id ?? null) : null,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Every id an entry names: its subject, its restaurant and any id in its data, changes included. */
export function mentionedIds(
  entries: (Pick<AuditLogDto, 'entityId' | 'data'> & { tenantId?: string | null })[],
) {
  const ids = new Set<string>();
  const walk = (value: unknown, depth: number) => {
    if (typeof value === 'string') {
      if (UUID.test(value)) ids.add(value);
    } else if (depth < 4 && value && typeof value === 'object') {
      for (const inner of Object.values(value)) walk(inner, depth + 1);
    }
  };
  for (const entry of entries) {
    ids.add(entry.entityId);
    if (entry.tenantId) ids.add(entry.tenantId);
    walk(entry.data, 0);
  }
  return [...ids].slice(0, 1000);
}
