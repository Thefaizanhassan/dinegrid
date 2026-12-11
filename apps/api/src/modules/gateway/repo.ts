import { and, desc, eq, gte, sql, type SQL } from 'drizzle-orm';
import type { TenantDb } from '../../db/tenant';
import { gatewayOrders, paymentGatewayAccounts, users } from '../../db/schema';

// ---------------------------------------------------------------- the restaurant's account

export function findAccount(tdb: TenantDb) {
  return tdb.db
    .select({ account: paymentGatewayAccounts, updatedByName: users.displayName })
    .from(paymentGatewayAccounts)
    .leftJoin(users, eq(users.id, paymentGatewayAccounts.updatedByUserId))
    .where(tdb.scope(paymentGatewayAccounts.tenantId))
    .get();
}

/** True while the account is at the version read (none saved yet: `null`). */
export function accountAtVersionSql(tdb: TenantDb, version: number | null): SQL {
  const at = sql`SELECT 1 FROM ${paymentGatewayAccounts} WHERE ${paymentGatewayAccounts.tenantId} = ${tdb.tenantId}`;
  return version === null
    ? sql`NOT EXISTS (${at})`
    : sql`EXISTS (${at} AND ${paymentGatewayAccounts.version} = ${version})`;
}

export type AccountValues = Omit<
  typeof paymentGatewayAccounts.$inferInsert,
  'tenantId' | 'version'
>;

export function saveAccount(tdb: TenantDb, values: AccountValues) {
  return tdb.db
    .insert(paymentGatewayAccounts)
    .values(tdb.row<typeof paymentGatewayAccounts.$inferInsert>({ ...values, version: 1 }))
    .onConflictDoUpdate({
      target: paymentGatewayAccounts.tenantId,
      set: { ...values, version: sql`${paymentGatewayAccounts.version} + 1` },
    });
}

export function deleteAccount(tdb: TenantDb) {
  return tdb.db.delete(paymentGatewayAccounts).where(tdb.scope(paymentGatewayAccounts.tenantId));
}

// ---------------------------------------------------------------- online payment attempts

export type NewGatewayOrder = Omit<typeof gatewayOrders.$inferInsert, 'tenantId'>;

export function insertGatewayOrder(tdb: TenantDb, row: NewGatewayOrder) {
  return tdb.db.insert(gatewayOrders).values(tdb.row<typeof gatewayOrders.$inferInsert>(row));
}

export function findGatewayOrder(tdb: TenantDb, id: string) {
  return tdb.db
    .select()
    .from(gatewayOrders)
    .where(tdb.scope(gatewayOrders.tenantId, eq(gatewayOrders.id, id)))
    .get();
}

export function findByProviderOrder(tdb: TenantDb, providerOrderId: string) {
  return tdb.db
    .select()
    .from(gatewayOrders)
    .where(tdb.scope(gatewayOrders.tenantId, eq(gatewayOrders.providerOrderId, providerOrderId)))
    .get();
}

/** The bill's latest attempt not completed, for `amountMinor`, still holding the bill. */
export function openAttempt(tdb: TenantDb, billId: string, amountMinor: number, now: number) {
  return tdb.db
    .select()
    .from(gatewayOrders)
    .where(
      tdb.scope(
        gatewayOrders.tenantId,
        eq(gatewayOrders.billId, billId),
        eq(gatewayOrders.status, 'created'),
        eq(gatewayOrders.amountMinor, amountMinor),
        sql`${gatewayOrders.holdUntil} > ${now}`,
      ),
    )
    .orderBy(desc(gatewayOrders.createdAt))
    .get();
}

export async function attemptsSince(tdb: TenantDb, billId: string, since: number) {
  const row = await tdb.db
    .select({ n: sql<number>`count(*)` })
    .from(gatewayOrders)
    .where(
      tdb.scope(
        gatewayOrders.tenantId,
        and(eq(gatewayOrders.billId, billId), gte(gatewayOrders.createdAt, since)),
      ),
    )
    .get();
  return Number(row?.n ?? 0);
}

/** True while the attempt has not been completed (paid or set aside). */
export function attemptOpenSql(tdb: TenantDb, id: string): SQL {
  return sql`EXISTS (SELECT 1 FROM ${gatewayOrders} WHERE ${gatewayOrders.tenantId} = ${tdb.tenantId}
    AND ${gatewayOrders.id} = ${id} AND ${gatewayOrders.status} = 'created')`;
}

export function completeAttempt(
  tdb: TenantDb,
  id: string,
  values: {
    status: 'paid' | 'unapplied';
    providerPaymentId: string;
    paymentId: string | null;
    updatedAt: number;
  },
) {
  return tdb.db
    .update(gatewayOrders)
    .set(values)
    .where(
      tdb.scope(
        gatewayOrders.tenantId,
        eq(gatewayOrders.id, id),
        eq(gatewayOrders.status, 'created'),
      ),
    );
}
