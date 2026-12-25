import {
  BRANCH_CODE_MAX_LENGTH,
  BRANCH_CODE_MIN_LENGTH,
  BRANCH_STATUSES,
  STATE_CODES,
} from '@dinegrid/shared';
import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { col, idColumn, inList, timestamps } from './helpers';
import { tenants } from './platform';

/**
 * A restaurant's outlet. Tenant-owned: every query goes through TenantDb.
 * A restaurant archives a branch and never deletes it: orders, invoices and stock refer to
 * it. Only a Super Admin deletes one, with everything that belongs to it (D-251).
 */
export const branches = sqliteTable(
  'branches',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    name: text('name').notNull(),
    /** Upper-case, unique within the tenant, e.g. BLR-01. */
    code: text('code').notNull(),
    addressLine1: text('address_line1').notNull(),
    addressLine2: text('address_line2'),
    city: text('city').notNull(),
    /** GST state code, e.g. '29' for Karnataka. */
    stateCode: text('state_code').notNull(),
    postalCode: text('postal_code').notNull(),
    phoneE164: text('phone_e164'),
    /** NULL when the branch is not GST-registered. Its first two digits equal state_code. */
    gstin: text('gstin'),
    status: text('status', { enum: BRANCH_STATUSES }).notNull(),
    archivedAt: integer('archived_at', { mode: 'number' }),
    /**
     * When a Super Admin began deleting it (D-251). The rows go in chunks, so it can stop
     * half-way: until it is finished the outlet stays archived and cannot be restored. No
     * CHECK, so adding it needed no table rebuild.
     */
    deletionStartedAt: integer('deletion_started_at', { mode: 'number' }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('branches_tenant_code_unique').on(t.tenantId, t.code),
    // Target of composite foreign keys that pin child rows to the branch's own tenant.
    uniqueIndex('branches_id_tenant_unique').on(t.id, t.tenantId),
    index('branches_tenant_status_idx').on(t.tenantId, t.status),
    check('branches_name_check', sql`length(trim(${col(t.name)})) BETWEEN 1 AND 120`),
    check(
      'branches_code_check',
      sql`length(${col(t.code)}) BETWEEN ${sql.raw(String(BRANCH_CODE_MIN_LENGTH))} AND ${sql.raw(String(BRANCH_CODE_MAX_LENGTH))}
        AND ${col(t.code)} NOT GLOB '*[^A-Z0-9-]*'
        AND ${col(t.code)} NOT GLOB '-*'
        AND ${col(t.code)} NOT GLOB '*-'
        AND ${col(t.code)} NOT GLOB '*--*'`,
    ),
    check(
      'branches_address_check',
      sql`length(trim(${col(t.addressLine1)})) BETWEEN 1 AND 200
        AND (${col(t.addressLine2)} IS NULL OR length(${col(t.addressLine2)}) BETWEEN 1 AND 200)
        AND length(trim(${col(t.city)})) BETWEEN 1 AND 100`,
    ),
    check('branches_state_code_check', inList(t.stateCode, STATE_CODES)),
    check(
      'branches_postal_code_check',
      sql`${col(t.postalCode)} GLOB '[1-9][0-9][0-9][0-9][0-9][0-9]'`,
    ),
    check(
      'branches_phone_check',
      sql`${col(t.phoneE164)} IS NULL OR (${col(t.phoneE164)} GLOB '+[1-9]*' AND ${col(t.phoneE164)} NOT GLOB '+*[^0-9]*' AND length(${col(t.phoneE164)}) BETWEEN 8 AND 16)`,
    ),
    // Layout and state only; the check character is verified by the application. Split into
    // short patterns: D1 rejects LIKE/GLOB patterns longer than 50 bytes.
    check(
      'branches_gstin_check',
      sql`${col(t.gstin)} IS NULL OR (
        length(${col(t.gstin)}) = 15
        AND substr(${col(t.gstin)}, 1, 2) = ${col(t.stateCode)}
        AND substr(${col(t.gstin)}, 3, 5) GLOB '[A-Z][A-Z][A-Z][A-Z][A-Z]'
        AND substr(${col(t.gstin)}, 8, 4) GLOB '[0-9][0-9][0-9][0-9]'
        AND substr(${col(t.gstin)}, 12, 1) GLOB '[A-Z]'
        AND substr(${col(t.gstin)}, 13, 1) GLOB '[1-9A-Z]'
        AND substr(${col(t.gstin)}, 14, 1) = 'Z'
        AND substr(${col(t.gstin)}, 15, 1) GLOB '[0-9A-Z]')`,
    ),
    check('branches_status_check', inList(t.status, BRANCH_STATUSES)),
    check(
      'branches_archived_check',
      sql`(${col(t.status)} = 'archived') = (${col(t.archivedAt)} IS NOT NULL)`,
    ),
    check('branches_timestamps_check', sql`${col(t.updatedAt)} >= ${col(t.createdAt)}`),
  ],
);

export type Branch = typeof branches.$inferSelect;
export type NewBranch = typeof branches.$inferInsert;
