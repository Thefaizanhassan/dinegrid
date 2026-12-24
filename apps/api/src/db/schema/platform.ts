import {
  PLATFORM_ROLES,
  SLUG_MAX_LENGTH,
  SLUG_MIN_LENGTH,
  SUPPORTED_CURRENCIES,
  TENANT_STATUSES,
  USER_STATUSES,
  DEFAULT_TIMEZONE,
} from '@dinegrid/shared';
import { sql } from 'drizzle-orm';
import { check, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { col, idColumn, inList, timestamps } from './helpers';

/**
 * Control-plane tables: platform-wide, not owned by any one tenant.
 * Tenant-owned tables (branches, menus, orders, ...) live in other schema files and always
 * carry `tenant_id`.
 */

/** One restaurant business account: the subscribing, billed entity (decision D-014). */
export const tenants = sqliteTable(
  'tenants',
  {
    id: idColumn(),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    status: text('status', { enum: TENANT_STATUSES }).notNull(),
    currency: text('currency', { enum: SUPPORTED_CURRENCIES }).notNull().default('INR'),
    timezone: text('timezone').notNull().default(DEFAULT_TIMEZONE),
    /**
     * When a Super Admin finished clearing the restaurant's data (D-230). The row stays, with
     * status `closed`, so the action remains on record; `closed` without it is a clearing
     * that was interrupted and can be continued.
     */
    clearedAt: integer('cleared_at', { mode: 'number' }),
    ...timestamps(),
  },
  (t) => [
    check('tenants_status_check', inList(t.status, TENANT_STATUSES)),
    check('tenants_currency_check', inList(t.currency, SUPPORTED_CURRENCIES)),
    // Mirrors isValidSlug(): [a-z0-9] groups joined by single hyphens.
    check(
      'tenants_slug_check',
      sql`length(${col(t.slug)}) BETWEEN ${sql.raw(String(SLUG_MIN_LENGTH))} AND ${sql.raw(String(SLUG_MAX_LENGTH))}
        AND ${col(t.slug)} NOT GLOB '*[^a-z0-9-]*'
        AND ${col(t.slug)} NOT GLOB '-*'
        AND ${col(t.slug)} NOT GLOB '*-'
        AND ${col(t.slug)} NOT GLOB '*--*'`,
    ),
    check('tenants_name_check', sql`length(trim(${col(t.name)})) BETWEEN 1 AND 120`),
    check('tenants_timestamps_check', sql`${col(t.updatedAt)} >= ${col(t.createdAt)}`),
  ],
);

/**
 * A person who signs in to DineGrid (staff or Super Admin). One identity across tenants;
 * what they may do in a tenant comes from memberships (Task 1.8). Guests/customers are a
 * separate, per-tenant table (Phase 2).
 */
export const users = sqliteTable(
  'users',
  {
    id: idColumn(),
    /** Stored lower-cased, so the unique index is case-insensitive in effect. */
    email: text('email').notNull().unique(),
    /** E.164, e.g. +919876543210. Optional; not unique (shared phones exist). */
    phoneE164: text('phone_e164'),
    /** Self-describing hash string (algorithm + params + salt + hash). NULL = no password set; password sign-in impossible. */
    passwordHash: text('password_hash'),
    displayName: text('display_name').notNull(),
    platformRole: text('platform_role', { enum: PLATFORM_ROLES }),
    status: text('status', { enum: USER_STATUSES }).notNull(),
    /**
     * When the person proved they own `email` (D-227). Null: not yet, and every screen but
     * Account is closed to them. Accounts made before email verification count as verified.
     */
    emailVerifiedAt: integer('email_verified_at', { mode: 'number' }),
    ...timestamps(),
  },
  (t) => [
    check(
      'users_email_check',
      sql`${col(t.email)} = lower(${col(t.email)}) AND length(${col(t.email)}) BETWEEN 3 AND 254 AND ${col(t.email)} LIKE '%_@_%'`,
    ),
    check(
      'users_phone_check',
      sql`${col(t.phoneE164)} IS NULL OR (${col(t.phoneE164)} GLOB '+[1-9]*' AND ${col(t.phoneE164)} NOT GLOB '+*[^0-9]*' AND length(${col(t.phoneE164)}) BETWEEN 8 AND 16)`,
    ),
    check('users_display_name_check', sql`length(trim(${col(t.displayName)})) BETWEEN 1 AND 120`),
    check(
      'users_platform_role_check',
      sql`${col(t.platformRole)} IS NULL OR ${inList(t.platformRole, PLATFORM_ROLES)}`,
    ),
    check('users_status_check', inList(t.status, USER_STATUSES)),
    check('users_timestamps_check', sql`${col(t.updatedAt)} >= ${col(t.createdAt)}`),
  ],
);

export type Tenant = typeof tenants.$inferSelect;
export type NewTenant = typeof tenants.$inferInsert;
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
