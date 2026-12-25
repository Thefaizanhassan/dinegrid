import { and, eq, getTableColumns, getTableName, is, isNull, ne, or, sql } from 'drizzle-orm';
import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { runBatch, type Database } from '../../db/client';
import { constraintViolation } from '../../db/errors';
import * as schema from '../../db/schema';
import type { Tenant } from '../../db/schema';
import { errors } from '../../lib/errors';
import { isUuid } from '../../lib/id';
import { auditEntryIf, type AuditActor } from '../audit/service';
import * as repo from './repo';

/**
 * Clearing a restaurant's data for good (D-230). Super Admin only, on a suspended restaurant.
 *
 * The tables come from the schema itself, children before the tables they refer to, so a
 * table added later is cleared too. Rows go in chunks, not one transaction: a busy
 * restaurant has more than one D1 batch can delete. The restaurant is therefore closed
 * first, with the audit entry; if the work stops half-way it stays closed, and clearing it
 * again carries on from there. `cleared_at` is set only when nothing is left.
 *
 * Deleting a restaurant (D-250) does the same work and then removes the restaurant itself.
 */

const { auditLogs, authSessions, memberships, tenants, users } = schema;

/** Rows deleted by one statement. */
export const CHUNK = 1_000;
/** Statements in one request; a very large restaurant needs the action more than once. */
export const MAX_STATEMENTS = 600;
/** R2 lists and deletes at most this many objects at a time. */
const MEDIA_PAGE = 1_000;

const allTables = (Object.values(schema) as unknown[]).filter((t): t is SQLiteTable =>
  is(t, SQLiteTable),
);
const tenantColumn = (t: SQLiteTable) => getTableColumns(t).tenantId;

/** Every table with a `tenant_id`, each before the tables it refers to. */
export function tenantTables(): SQLiteTable[] {
  const owned = allTables.filter((t) => tenantColumn(t));
  const parents = new Map(
    owned.map((t) => [
      t,
      getTableConfig(t)
        .foreignKeys.map((fk) => fk.reference().foreignTable)
        .filter((p) => p !== t && owned.includes(p)),
    ]),
  );
  const order: SQLiteTable[] = [];
  const left = new Set(owned);
  while (left.size > 0) {
    const free = [...left].filter((t) => ![...left].some((c) => parents.get(c)?.includes(t)));
    if (free.length === 0) throw new Error('Tenant tables refer to each other in a circle');
    for (const t of free) {
      order.push(t);
      left.delete(t);
    }
  }
  return order;
}

/** What goes from one table: everything of the tenant, but the record of the clearing. */
function rowsOf(t: SQLiteTable, tenantId: string) {
  const column = tenantColumn(t);
  if (!column) throw new Error(`${getTableName(t)} has no tenant_id`);
  return t === auditLogs
    ? and(eq(auditLogs.tenantId, tenantId), ne(auditLogs.action, 'tenant.cleared'))
    : eq(column, tenantId);
}

/** Newest first, so a row that refers to an older one of the same table goes before it. */
const deleteChunk = (db: Database, t: SQLiteTable, tenantId: string) =>
  db.delete(t).where(
    sql`rowid IN (SELECT rowid FROM ${t} WHERE ${rowsOf(t, tenantId)}
      ORDER BY rowid DESC LIMIT ${CHUNK})`,
  );

export async function refuseClosed(db: Database, id: string) {
  const tenant = isUuid(id) ? await repo.findTenant(db, id) : undefined;
  if (tenant?.status === 'closed') throw errors.conflict('This restaurant is closed');
}

type Confirmation = { slug: string; reason: string };

/** The restaurant, or 404; and the address name typed must be its own. */
async function confirmed(db: Database, id: string, input: Confirmation) {
  const tenant = isUuid(id) ? await repo.findTenant(db, id) : undefined;
  if (!tenant) throw errors.notFound('Restaurant');
  return {
    tenant,
    checkName: () => {
      if (input.slug === tenant.slug) return;
      throw errors.validation([
        { path: 'slug', message: `Type ${tenant.slug} to confirm this is the right restaurant` },
      ]);
    },
  };
}

export async function clearTenant(
  db: Database,
  media: R2Bucket,
  id: string,
  input: Confirmation,
  actor: AuditActor,
  now: number,
): Promise<void> {
  const { tenant, checkName } = await confirmed(db, id, input);
  if (tenant.clearedAt !== null) throw errors.conflict('This restaurant is already cleared');
  if (tenant.status !== 'suspended' && tenant.status !== 'closed') {
    throw errors.conflict('Suspend the restaurant before clearing its data');
  }
  checkName();
  await close(db, tenant, input.reason, actor, now);
  if (!(await removeData(db, media, id))) return;
  // One batch: whatever came in meanwhile goes too, and only then is it marked cleared.
  await runBatch(db, [
    ...sweep(db, id),
    db
      .update(tenants)
      .set({ clearedAt: now, updatedAt: now })
      .where(and(eq(tenants.id, id), eq(tenants.status, 'closed'))),
  ]);
}

/**
 * Deletes the restaurant itself with everything it has (D-250), whatever its status: it is
 * closed first, so its team and guests are locked out while the rows go. The only thing
 * left is one platform record of who deleted it, when and why. False when there was more
 * than one request can delete: it stays closed, and the same call carries on.
 */
export async function deleteTenant(
  db: Database,
  media: R2Bucket,
  id: string,
  input: Confirmation,
  actor: AuditActor,
  now: number,
  /** Statements this request may use; the tests stop it half-way with fewer. */
  budget = MAX_STATEMENTS,
): Promise<boolean> {
  const { tenant, checkName } = await confirmed(db, id, input);
  checkName();
  await close(db, tenant, input.reason, actor, now);
  if (!(await removeData(db, media, id, budget))) return false;
  await runBatch(db, [
    ...sweep(db, id),
    db.delete(auditLogs).where(eq(auditLogs.tenantId, id)),
    db.delete(tenants).where(and(eq(tenants.id, id), eq(tenants.status, 'closed'))),
    // Two admins at once: only the one whose statement removed it leaves the record.
    auditEntryIf(
      db,
      actor,
      {
        tenantId: null,
        action: 'tenant.deleted',
        entityType: 'tenant',
        entityId: id,
        data: { name: tenant.name, slug: tenant.slug, reason: input.reason },
      },
      now,
      sql`changes() = 1`,
    ),
  ]);
  return true;
}

/** Closes the restaurant, with the record of why, unless it is closed already. */
async function close(db: Database, tenant: Tenant, reason: string, actor: AuditActor, now: number) {
  const { id } = tenant;
  if (tenant.status !== 'closed') {
    const [closed] = await db.batch([
      repo.setTenantStatus(db, id, tenant.status, 'closed', now),
      auditEntryIf(
        db,
        actor,
        {
          tenantId: id,
          action: 'tenant.cleared',
          entityType: 'tenant',
          entityId: id,
          data: { name: tenant.name, slug: tenant.slug, reason },
        },
        now,
        repo.tenantChangedTo(id, 'closed', now),
      ),
    ]);
    if (closed.meta.changes !== 1) {
      throw errors.conflict('The restaurant was changed by someone else; reload and try again');
    }
  }
}

/** Files, rows and accounts, in chunks. False when there is more than one request can do. */
async function removeData(
  db: Database,
  media: R2Bucket,
  id: string,
  left = MAX_STATEMENTS,
): Promise<boolean> {
  await clearMedia(media, id);

  for (const t of tenantTables()) {
    // Memberships last, one person at a time: they say whose accounts to remove.
    if (t === memberships) continue;
    for (let more = true; more;) {
      if (left-- <= 0) return false;
      const { meta } = await deleteChunk(db, t, id);
      more = meta.changes >= CHUNK;
    }
  }
  const members = await db
    .select({ id: memberships.id, userId: memberships.userId, role: users.platformRole })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.tenantId, id))
    .limit(CHUNK)
    .all();
  for (const m of members) {
    if (left-- <= 0) return false;
    await removeMember(db, id, m);
  }
  return members.length < CHUNK;
}

/** For the closing batch: signed-in sessions let go of it, and late rows of every table go. */
const sweep = (db: Database, id: string) => [
  db.update(authSessions).set({ activeTenantId: null }).where(eq(authSessions.activeTenantId, id)),
  ...tenantTables().map((t) => db.delete(t).where(rowsOf(t, id))),
];

/** Every object of the restaurant, by its folder, including any the database lost track of. */
async function clearMedia(media: R2Bucket, tenantId: string) {
  for (;;) {
    // Always the first page: what it lists is deleted before the next look.
    const { objects } = await media.list({ prefix: `tenants/${tenantId}/`, limit: MEDIA_PAGE });
    if (objects.length === 0) return;
    await media.delete(objects.map((o) => o.key));
  }
}

/**
 * Removes a membership and, when the person belongs to no other restaurant and is not a
 * Super Admin, their account with its sign-in history. An account that another restaurant's
 * records still name (someone who once worked there) is refused by the database's foreign
 * keys and stays.
 */
async function removeMember(
  db: Database,
  tenantId: string,
  m: { id: string; userId: string; role: string | null },
) {
  const membership = db
    .delete(memberships)
    .where(and(eq(memberships.id, m.id), eq(memberships.tenantId, tenantId)));
  const elsewhere = await db
    .select({ id: memberships.id })
    .from(memberships)
    .where(and(eq(memberships.userId, m.userId), ne(memberships.tenantId, tenantId)))
    .limit(1)
    .get();
  if (elsewhere || m.role !== null) {
    await membership;
    return;
  }
  try {
    await db.batch([
      membership,
      db
        .delete(auditLogs)
        .where(
          and(
            isNull(auditLogs.tenantId),
            or(eq(auditLogs.actorUserId, m.userId), eq(auditLogs.entityId, m.userId)),
          ),
        ),
      // Sessions and sign-in links go with the account (ON DELETE CASCADE).
      db.delete(users).where(and(eq(users.id, m.userId), isNull(users.platformRole))),
    ]);
  } catch (error) {
    if (constraintViolation(error)?.kind !== 'foreign_key') throw error;
    await membership;
  }
}
