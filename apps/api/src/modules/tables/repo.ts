import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import {
  diningTables,
  floors,
  qrCodes,
  type DiningTable,
  type Floor,
  type NewDiningTable,
  type NewFloor,
  type NewQrCode,
} from '../../db/schema';
import type { TenantDb } from '../../db/tenant';

export type StatusFilter = 'active' | 'archived' | 'all';

export function listFloors(tdb: TenantDb, branchId: string, filter: StatusFilter) {
  return tdb.db
    .select()
    .from(floors)
    .where(
      tdb.scope(
        floors.tenantId,
        eq(floors.branchId, branchId),
        filter === 'all' ? undefined : eq(floors.status, filter),
      ),
    )
    .orderBy(asc(floors.sortOrder), asc(floors.name))
    .all();
}

export function findFloor(tdb: TenantDb, id: string) {
  return tdb.db
    .select()
    .from(floors)
    .where(tdb.scope(floors.tenantId, eq(floors.id, id)))
    .get();
}

export function insertFloor(tdb: TenantDb, row: Omit<NewFloor, 'tenantId'>) {
  return tdb.db.insert(floors).values(tdb.row<NewFloor>(row));
}

export function updateFloor(
  tdb: TenantDb,
  id: string,
  patch: Partial<Omit<Floor, 'id' | 'tenantId' | 'branchId' | 'createdAt'>>,
) {
  return tdb.db
    .update(floors)
    .set(patch)
    .where(tdb.scope(floors.tenantId, eq(floors.id, id)));
}

/** Tables with their working QR code (if any). */
export function listTables(tdb: TenantDb, branchId: string, filter: StatusFilter) {
  return tdb.db
    .select({ table: diningTables, qr: qrCodes })
    .from(diningTables)
    .innerJoin(
      floors,
      and(eq(floors.id, diningTables.floorId), eq(floors.tenantId, diningTables.tenantId)),
    )
    .leftJoin(
      qrCodes,
      and(
        eq(qrCodes.tableId, diningTables.id),
        eq(qrCodes.tenantId, diningTables.tenantId),
        isNull(qrCodes.revokedAt),
      ),
    )
    .where(
      tdb.scope(
        diningTables.tenantId,
        eq(diningTables.branchId, branchId),
        filter === 'all' ? undefined : eq(diningTables.status, filter),
      ),
    )
    .orderBy(
      asc(floors.sortOrder),
      asc(floors.name),
      asc(diningTables.sortOrder),
      asc(diningTables.code),
    )
    .all();
}

export function findTable(tdb: TenantDb, id: string) {
  return tdb.db
    .select({ table: diningTables, qr: qrCodes })
    .from(diningTables)
    .leftJoin(
      qrCodes,
      and(
        eq(qrCodes.tableId, diningTables.id),
        eq(qrCodes.tenantId, diningTables.tenantId),
        isNull(qrCodes.revokedAt),
      ),
    )
    .where(tdb.scope(diningTables.tenantId, eq(diningTables.id, id)))
    .get();
}

export function insertTable(tdb: TenantDb, row: Omit<NewDiningTable, 'tenantId'>) {
  return tdb.db.insert(diningTables).values(tdb.row<NewDiningTable>(row));
}

export function updateTable(
  tdb: TenantDb,
  id: string,
  patch: Partial<Omit<DiningTable, 'id' | 'tenantId' | 'branchId' | 'createdAt'>>,
) {
  return tdb.db
    .update(diningTables)
    .set(patch)
    .where(tdb.scope(diningTables.tenantId, eq(diningTables.id, id)));
}

export function insertQr(tdb: TenantDb, row: Omit<NewQrCode, 'tenantId'>) {
  return tdb.db.insert(qrCodes).values(tdb.row<NewQrCode>(row));
}

/** Revokes the table's working QR code (no-op when it has none). */
export function revokeQr(tdb: TenantDb, tableId: string, now: number) {
  return tdb.db
    .update(qrCodes)
    .set({ revokedAt: now })
    .where(tdb.scope(qrCodes.tenantId, eq(qrCodes.tableId, tableId), isNull(qrCodes.revokedAt)));
}

/** Active tables on a floor (a floor with tables cannot be archived). */
export async function activeTableCount(tdb: TenantDb, floorId: string) {
  const row = await tdb.db
    .select({ n: sql<number>`count(*)` })
    .from(diningTables)
    .where(
      tdb.scope(
        diningTables.tenantId,
        eq(diningTables.floorId, floorId),
        eq(diningTables.status, 'active'),
      ),
    )
    .get();
  return row?.n ?? 0;
}

/** Next sort position at the end of a list (floors of an outlet, tables of a floor). */
export async function nextFloorSort(tdb: TenantDb, branchId: string) {
  const row = await tdb.db
    .select({ n: sql<number>`coalesce(max(${floors.sortOrder}) + 1, 0)` })
    .from(floors)
    .where(tdb.scope(floors.tenantId, eq(floors.branchId, branchId)))
    .get();
  return Math.min(row?.n ?? 0, 10_000);
}

export async function nextTableSort(tdb: TenantDb, floorId: string) {
  const row = await tdb.db
    .select({ n: sql<number>`coalesce(max(${diningTables.sortOrder}) + 1, 0)` })
    .from(diningTables)
    .where(tdb.scope(diningTables.tenantId, eq(diningTables.floorId, floorId)))
    .get();
  return Math.min(row?.n ?? 0, 10_000);
}

type Place = { id: string; x: number; y: number };

/** True when every table named is an active table of this tenant and floor. */
export function allOnFloorSql(tdb: TenantDb, floorId: string, places: readonly Place[]) {
  const ids = JSON.stringify(places.map((p) => p.id));
  return sql`(SELECT count(*) FROM ${diningTables}
    WHERE ${tdb.scope(diningTables.tenantId, eq(diningTables.floorId, floorId), eq(diningTables.status, 'active'))}
      AND ${diningTables.id} IN (SELECT value FROM json_each(${ids}))) = ${places.length}`;
}

/** Writes every position in one statement, however many tables the floor has. */
export function setPositions(tdb: TenantDb, floorId: string, places: readonly Place[]) {
  const xs = JSON.stringify(Object.fromEntries(places.map((p) => [p.id, p.x])));
  const ys = JSON.stringify(Object.fromEntries(places.map((p) => [p.id, p.y])));
  const at = (json: string) =>
    sql<number>`(SELECT value FROM json_each(${json}) WHERE key = ${diningTables.id})`;
  return tdb.db
    .update(diningTables)
    .set({ posX: at(xs), posY: at(ys) })
    .where(
      tdb.scope(
        diningTables.tenantId,
        eq(diningTables.floorId, floorId),
        sql`${diningTables.id} IN (SELECT key FROM json_each(${xs}))`,
      ),
    );
}
