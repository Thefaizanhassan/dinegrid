import { and, eq, getTableColumns, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { getTableConfig, type SQLiteTable } from 'drizzle-orm/sqlite-core';
import { runBatch, type Database } from '../../db/client';
import { constraintViolation } from '../../db/errors';
import * as schema from '../../db/schema';
import { errors } from '../../lib/errors';
import { isUuid } from '../../lib/id';
import { auditEntryIf, type AuditActor } from '../audit/service';
import { CHUNK, MAX_STATEMENTS, tenantTables } from './clear';

/**
 * Deleting one outlet for good (D-251). Super Admin only.
 *
 * What belongs to the outlet comes from the schema: every table with a `branch_id`, and
 * every table that refers to one of those (an order's lines, a line's add-ons…), so a table
 * added later is covered too. What the restaurant shares stays: menu, customers, coupons
 * and team. Rows go in chunks, like clearing a restaurant (D-230): the outlet is archived
 * and marked first, and if the work stops half-way the same call carries on.
 */

const {
  auditLogs,
  authSessions,
  bills,
  branches,
  couponRedemptions,
  coupons,
  idempotencyKeys,
  invitations,
  loyaltyEntries,
  membershipBranches,
  memberships,
  orders,
  payments,
  staffNotificationPrefs,
  users,
} = schema;

/** Takes the deleted bill's place in a customer's points history. */
const POINTS_REASON = 'From an outlet that was deleted';

/** The outlet, always with the restaurant it was found in. */
type Outlet = { tenantId: string; id: string };

const branchColumn = (t: SQLiteTable) => getTableColumns(t).branchId;

/** The columns of a table that refer to the `id` of one of `tables`. */
function linksTo(t: SQLiteTable, tables: ReadonlySet<SQLiteTable>) {
  return getTableConfig(t).foreignKeys.flatMap((fk) => {
    const { columns, foreignColumns, foreignTable: table } = fk.reference();
    const at = foreignColumns.findIndex((c) => c.name === 'id');
    const [column, key] = [columns[at], foreignColumns[at]];
    return table !== t && tables.has(table) && column && key ? [{ column, key, table }] : [];
  });
}

/** Every table with rows of an outlet, each before the tables it refers to. */
export function outletTables(): SQLiteTable[] {
  const order = tenantTables();
  const owned = new Set<SQLiteTable>([branches, ...order.filter(branchColumn)]);
  for (let before = 0; before < owned.size;) {
    before = owned.size;
    for (const t of order) if (linksTo(t, owned).length > 0) owned.add(t);
  }
  return order.filter((t) => owned.has(t));
}

/** Which rows of a table are the outlet's: by its own column, or by what they refer to. */
function rowsOf(t: SQLiteTable, o: Outlet, owned: ReadonlySet<SQLiteTable>): SQL {
  const { tenantId } = getTableColumns(t);
  const own = t === branches ? branches.id : branchColumn(t);
  const which = own
    ? eq(own, o.id)
    : or(
        ...linksTo(t, owned).map(
          ({ column, key, table }) =>
            sql`${column} IN (SELECT ${key} FROM ${table} WHERE ${rowsOf(table, o, owned)})`,
        ),
      );
  if (!tenantId || !which) throw new Error(`${getTableConfig(t).name} has no way to an outlet`);
  return sql`${eq(tenantId, o.tenantId)} AND (${which})`;
}

/** Deletes rows matching `where`, newest first; all of them, or one chunk. */
const remove = (db: Database, t: SQLiteTable, where: SQL, chunk: boolean) =>
  db
    .delete(t)
    .where(
      chunk
        ? sql`rowid IN (SELECT rowid FROM ${t} WHERE ${where} ORDER BY rowid DESC LIMIT ${CHUNK})`
        : where,
    );

/** The log's entries matching `where`, but never the record of the deletion. */
const logs = (o: Outlet, where: SQL) =>
  sql`${auditLogs.tenantId} = ${o.tenantId} AND ${auditLogs.action} <> 'branch.deleted' AND ${where}`;

/** Every statement that removes the outlet's rows, in an order the foreign keys accept. */
function statements(db: Database, o: Outlet, chunk: boolean) {
  const order = outletTables();
  const owned = new Set(order);
  const of = (t: SQLiteTable) => rowsOf(t, o, owned);
  const idsOf = (t: typeof orders | typeof bills | typeof payments) =>
    sql`${idempotencyKeys.resultId} IN (SELECT ${t.id} FROM ${t} WHERE ${of(t)})`;
  const list = [
    ...[orders, bills, payments].map((t) =>
      remove(
        db,
        idempotencyKeys,
        sql`${idempotencyKeys.tenantId} = ${o.tenantId} AND ${idsOf(t)}`,
        chunk,
      ),
    ),
    remove(
      db,
      auditLogs,
      logs(o, sql`json_extract(${auditLogs.data}, '$.branchId') = ${o.id}`),
      chunk,
    ),
  ];
  for (const t of order) {
    // The outlet itself goes in the closing batch.
    if (t === branches && chunk) continue;
    // Says who works only here; removed after those people (see `deleteOutlet`).
    if (t === membershipBranches && chunk) continue;
    const { id } = getTableColumns(t);
    if (id) {
      const about = sql`${auditLogs.entityId} IN (SELECT ${id} FROM ${t} WHERE ${of(t)})`;
      list.push(remove(db, auditLogs, logs(o, about), chunk));
    }
    if (t !== loyaltyEntries) list.push(remove(db, t, of(t), chunk));
  }
  return list;
}

/**
 * A customer's points are the restaurant's, good at every outlet: the balance stays, and
 * the history keeps the change without the bill it came from.
 */
const keepPoints = (db: Database, o: Outlet) =>
  db
    .update(loyaltyEntries)
    .set({ kind: 'adjust', billId: null, reason: POINTS_REASON, createdByUserId: null })
    .where(rowsOf(loyaltyEntries, o, new Set(outletTables())));

/** Coupons and invitations list outlets by id; one that was only for this outlet goes. */
function unlist(db: Database, o: Outlet) {
  const lists = (t: typeof coupons | typeof invitations) =>
    sql`${t.tenantId} = ${o.tenantId}
      AND EXISTS (SELECT 1 FROM json_each(${t.branchIds}) WHERE value = ${o.id})`;
  const only = (t: typeof coupons | typeof invitations) =>
    sql`${lists(t)} AND json_array_length(${t.branchIds}) = 1`;
  const without = (t: typeof coupons | typeof invitations) =>
    sql`(SELECT json_group_array(value) FROM json_each(${t.branchIds}) WHERE value <> ${o.id})`;
  // A coupon still named by another outlet's bill (its outlets were changed) is archived.
  const unused = sql`${only(coupons)} AND NOT EXISTS
    (SELECT 1 FROM ${couponRedemptions} WHERE ${couponRedemptions.couponId} = ${coupons.id})`;
  const about = (t: typeof coupons | typeof invitations, where: SQL) =>
    db
      .delete(auditLogs)
      .where(logs(o, sql`${auditLogs.entityId} IN (SELECT ${t.id} FROM ${t} WHERE ${where})`));
  return [
    about(invitations, only(invitations)),
    db.delete(invitations).where(only(invitations)),
    db
      .update(invitations)
      .set({ branchIds: without(invitations) })
      .where(lists(invitations)),
    about(coupons, unused),
    db.delete(coupons).where(unused),
    db.update(coupons).set({ status: 'archived' }).where(only(coupons)),
    db
      .update(coupons)
      .set({ branchIds: without(coupons) })
      .where(lists(coupons)),
  ];
}

/** False when there was more than one request can delete; the same call carries on. */
export async function deleteOutlet(
  db: Database,
  tenantId: string,
  branchId: string,
  input: { code: string; reason: string },
  actor: AuditActor,
  now: number,
  /** Statements this request may use; the tests stop it half-way with fewer. */
  left = MAX_STATEMENTS,
): Promise<boolean> {
  const outlet =
    isUuid(tenantId) && isUuid(branchId)
      ? await db
          .select()
          .from(branches)
          .where(and(eq(branches.id, branchId), eq(branches.tenantId, tenantId)))
          .get()
      : undefined;
  if (!outlet) throw errors.notFound('Outlet');
  if (input.code.toUpperCase() !== outlet.code) {
    throw errors.validation([
      { path: 'code', message: `Type ${outlet.code} to confirm this is the right outlet` },
    ]);
  }
  const o: Outlet = { tenantId, id: branchId };

  // Archived first: guests can no longer join or order, and staff no longer work in it.
  await db.batch([
    db
      .update(branches)
      .set({
        status: 'archived',
        archivedAt: sql`coalesce(${branches.archivedAt}, ${now})`,
        deletionStartedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(branches.id, branchId),
          eq(branches.tenantId, tenantId),
          isNull(branches.deletionStartedAt),
        ),
      ),
    auditEntryIf(
      db,
      actor,
      {
        tenantId,
        action: 'branch.deleted',
        entityType: 'branch',
        entityId: branchId,
        data: { name: outlet.name, code: outlet.code, reason: input.reason },
      },
      now,
      sql`changes() = 1`,
    ),
  ]);

  await keepPoints(db, o);
  for (const statement of statements(db, o, true)) {
    for (let more = true; more;) {
      if (left-- <= 0) return false;
      const { meta } = await statement;
      more = meta.changes >= CHUNK;
    }
  }
  const people = await onlyHere(db, o);
  for (const m of people) {
    if (left-- <= 0) return false;
    await removeStaff(db, o, m);
  }
  if (people.length >= CHUNK) return false;

  // One batch: whatever came in meanwhile goes too, and the outlet with it.
  await runBatch(db, [keepPoints(db, o), ...statements(db, o, false), ...unlist(db, o)]);
  return true;
}

/** Staff who work in this outlet and no other. */
const onlyHere = (db: Database, o: Outlet) =>
  db
    .select({ id: memberships.id, userId: memberships.userId, role: users.platformRole })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .innerJoin(membershipBranches, eq(membershipBranches.membershipId, memberships.id))
    .where(
      and(
        eq(memberships.tenantId, o.tenantId),
        eq(memberships.allBranches, false),
        eq(membershipBranches.branchId, o.id),
        sql`NOT EXISTS (SELECT 1 FROM membership_branches x
          WHERE x.membership_id = ${memberships.id} AND x.branch_id <> ${o.id})`,
      ),
    )
    .limit(CHUNK)
    .all();

/**
 * Someone who worked only in this outlet leaves the team, and their account goes unless
 * they belong to another restaurant, are a Super Admin, or records that stay still name
 * them (the foreign keys refuse it). Someone with records in another outlet, from when they
 * worked there, stays on the team list, disabled.
 */
async function removeStaff(
  db: Database,
  o: Outlet,
  m: { id: string; userId: string; role: string | null },
) {
  const mine = and(eq(memberships.id, m.id), eq(memberships.tenantId, o.tenantId));
  const leave = [
    db.delete(staffNotificationPrefs).where(eq(staffNotificationPrefs.membershipId, m.id)),
    db.delete(auditLogs).where(logs(o, sql`${auditLogs.entityId} = ${m.id}`)),
    db.delete(memberships).where(mine),
    db
      .update(authSessions)
      .set({ activeTenantId: null })
      .where(and(eq(authSessions.userId, m.userId), eq(authSessions.activeTenantId, o.tenantId))),
  ];
  const elsewhere = await db
    .select({ id: memberships.id })
    .from(memberships)
    .where(and(eq(memberships.userId, m.userId), ne(memberships.tenantId, o.tenantId)))
    .limit(1)
    .get();
  const account = [
    db
      .delete(invitations)
      .where(and(eq(invitations.tenantId, o.tenantId), eq(invitations.acceptedByUserId, m.userId))),
    db
      .delete(auditLogs)
      .where(
        and(
          isNull(auditLogs.tenantId),
          or(eq(auditLogs.actorUserId, m.userId), eq(auditLogs.entityId, m.userId)),
        ),
      ),
    db.delete(users).where(and(eq(users.id, m.userId), isNull(users.platformRole))),
  ];
  if (!elsewhere && m.role === null && (await accepted(db, [...leave, ...account]))) return;
  if (await accepted(db, leave)) return;
  await db.update(memberships).set({ status: 'disabled' }).where(mine);
}

/** Runs a batch; false when a foreign key refused it, and then nothing of it was done. */
async function accepted(db: Database, batch: Parameters<typeof runBatch>[1]) {
  try {
    await runBatch(db, batch);
    return true;
  } catch (error) {
    if (constraintViolation(error)?.kind !== 'foreign_key') throw error;
    return false;
  }
}
