import {
  FLOOR_NAME_MAX_LENGTH,
  FLOOR_STATUSES,
  SORT_ORDER_MAX,
  TABLE_CODE_MAX_LENGTH,
  TABLE_SEATS_MAX,
  TABLE_STATUSES,
} from '@dinegrid/shared';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { branches } from './branches';
import { col, idColumn, inList, timestamps } from './helpers';
import { tenants } from './platform';

const n = (value: number) => sql.raw(String(value));

/** An area of an outlet ("Ground floor", "Terrace"). Tenant-owned; archived, never deleted. */
export const floors = sqliteTable(
  'floors',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    name: text('name').notNull(),
    sortOrder: integer('sort_order', { mode: 'number' }).notNull(),
    status: text('status', { enum: FLOOR_STATUSES }).notNull(),
    archivedAt: integer('archived_at', { mode: 'number' }),
    /** When someone last arranged this floor's tables on the plan (D-229). */
    arrangedAt: integer('arranged_at', { mode: 'number' }),
    ...timestamps(),
  },
  (t) => [
    index('floors_tenant_branch_idx').on(t.tenantId, t.branchId),
    uniqueIndex('floors_branch_name_unique').on(t.branchId, t.name),
    // Target of the tables' composite key: a table's floor is in the table's own outlet.
    uniqueIndex('floors_id_branch_tenant_unique').on(t.id, t.branchId, t.tenantId),
    foreignKey({
      name: 'floors_branch_fk',
      columns: [t.branchId, t.tenantId],
      foreignColumns: [branches.id, branches.tenantId],
    }),
    check(
      'floors_name_check',
      sql`length(trim(${col(t.name)})) BETWEEN 1 AND ${n(FLOOR_NAME_MAX_LENGTH)}`,
    ),
    check('floors_sort_order_check', sql`${col(t.sortOrder)} BETWEEN 0 AND ${n(SORT_ORDER_MAX)}`),
    check('floors_status_check', inList(t.status, FLOOR_STATUSES)),
    check(
      'floors_archived_check',
      sql`(${col(t.status)} = 'archived') = (${col(t.archivedAt)} IS NOT NULL)`,
    ),
  ],
);

/** A dining table. Its code (as printed) is unique within the outlet. */
export const diningTables = sqliteTable(
  'dining_tables',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    floorId: text('floor_id').notNull(),
    code: text('code').notNull(),
    seats: integer('seats', { mode: 'number' }).notNull(),
    sortOrder: integer('sort_order', { mode: 'number' }).notNull(),
    status: text('status', { enum: TABLE_STATUSES }).notNull(),
    archivedAt: integer('archived_at', { mode: 'number' }),
    /**
     * The table's place on the floor plan, 0 to 1,000 each way; both NULL until arranged
     * (D-229). The API checks the range; no CHECK, so adding them needed no table rebuild.
     */
    posX: integer('pos_x', { mode: 'number' }),
    posY: integer('pos_y', { mode: 'number' }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('dining_tables_branch_code_unique').on(t.branchId, t.code),
    index('dining_tables_tenant_branch_idx').on(t.tenantId, t.branchId, t.status),
    index('dining_tables_floor_idx').on(t.floorId),
    // Target of composite keys from QR codes and (later) sessions and assignments.
    uniqueIndex('dining_tables_id_branch_tenant_unique').on(t.id, t.branchId, t.tenantId),
    foreignKey({
      name: 'dining_tables_floor_fk',
      columns: [t.floorId, t.branchId, t.tenantId],
      foreignColumns: [floors.id, floors.branchId, floors.tenantId],
    }),
    check(
      'dining_tables_code_check',
      sql`length(${col(t.code)}) BETWEEN 1 AND ${n(TABLE_CODE_MAX_LENGTH)}
        AND ${col(t.code)} NOT GLOB '*[^A-Z0-9-]*'
        AND ${col(t.code)} NOT GLOB '-*'
        AND ${col(t.code)} NOT GLOB '*-'
        AND ${col(t.code)} NOT GLOB '*--*'`,
    ),
    check('dining_tables_seats_check', sql`${col(t.seats)} BETWEEN 1 AND ${n(TABLE_SEATS_MAX)}`),
    check(
      'dining_tables_sort_order_check',
      sql`${col(t.sortOrder)} BETWEEN 0 AND ${n(SORT_ORDER_MAX)}`,
    ),
    check('dining_tables_status_check', inList(t.status, TABLE_STATUSES)),
    check(
      'dining_tables_archived_check',
      sql`(${col(t.status)} = 'archived') = (${col(t.archivedAt)} IS NOT NULL)`,
    ),
  ],
);

/**
 * QR codes printed on tables. The token is a random 192-bit value in the URL; it is stored
 * as is (not hashed) because the restaurant must be able to print the same code again. It
 * grants nothing beyond showing the table's menu. Regenerating revokes the old code.
 */
export const qrCodes = sqliteTable(
  'qr_codes',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    tableId: text('table_id').notNull(),
    token: text('token').notNull(),
    revokedAt: integer('revoked_at', { mode: 'number' }),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    uniqueIndex('qr_codes_token_unique').on(t.token),
    // One working QR code per table.
    uniqueIndex('qr_codes_active_table_unique')
      .on(t.tableId)
      .where(sql`${col(t.revokedAt)} IS NULL`),
    index('qr_codes_tenant_table_idx').on(t.tenantId, t.tableId),
    foreignKey({
      name: 'qr_codes_table_fk',
      columns: [t.tableId, t.branchId, t.tenantId],
      foreignColumns: [diningTables.id, diningTables.branchId, diningTables.tenantId],
    }),
    check(
      'qr_codes_token_check',
      sql`length(${col(t.token)}) = 32 AND ${col(t.token)} NOT GLOB '*[^A-Za-z0-9_-]*'`,
    ),
    check(
      'qr_codes_revoked_check',
      sql`${col(t.revokedAt)} IS NULL OR ${col(t.revokedAt)} >= ${col(t.createdAt)}`,
    ),
  ],
);

export type Floor = typeof floors.$inferSelect;
export type NewFloor = typeof floors.$inferInsert;
export type DiningTable = typeof diningTables.$inferSelect;
export type NewDiningTable = typeof diningTables.$inferInsert;
export type QrCode = typeof qrCodes.$inferSelect;
export type NewQrCode = typeof qrCodes.$inferInsert;
