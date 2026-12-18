import { sql } from 'drizzle-orm';
import { check, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { col, idColumn } from './helpers';
import { tenants } from './platform';

/**
 * CHECK for the stored phone form: +91 and ten digits, the first 6–9. Split into short
 * patterns: D1 rejects LIKE/GLOB patterns longer than 50 bytes.
 */
export const indianMobile = (column: Parameters<typeof col>[0]) =>
  sql`length(${col(column)}) = 13 AND ${col(column)} GLOB '+91[6-9]*' AND substr(${col(column)}, 5) NOT GLOB '*[^0-9]*'`;

/**
 * A restaurant's customers (Task 2.8): phone numbers verified by a one-time code. One row
 * per restaurant and number, so restaurants never share or see each other's customers.
 */
export const customers = sqliteTable(
  'customers',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    phone: text('phone').notNull(),
    /**
     * The name the customer goes by (D-211): taken from their name at the table when they
     * verify, and kept when they rename themselves while verified. Validated by the API
     * like a guest's name; no CHECK, so adding it needed no table rebuild.
     */
    name: text('name'),
    /**
     * The customer's own setting (D-214): open the menu with "Veg only" on. Only they change
     * it, from their account at a table with the number verified.
     */
    prefersVeg: integer('prefers_veg', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
    lastVerifiedAt: integer('last_verified_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    uniqueIndex('customers_tenant_phone_unique').on(t.tenantId, t.phone),
    // Target of guest_sessions' composite foreign key.
    uniqueIndex('customers_id_tenant_unique').on(t.id, t.tenantId),
    check('customers_phone_check', indianMobile(t.phone)),
    check('customers_time_check', sql`${col(t.lastVerifiedAt)} >= ${col(t.createdAt)}`),
  ],
);

export type Customer = typeof customers.$inferSelect;
