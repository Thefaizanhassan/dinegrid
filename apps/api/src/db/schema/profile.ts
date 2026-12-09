import { FONT_FAMILIES, IMAGE_TYPES, MEDIA_PURPOSES, THEME_MODES } from '@dinegrid/shared';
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
import { col, idColumn, inList, timestamps } from './helpers';
import { tenants, users } from './platform';

/**
 * Uploaded images (logos, banners, menu item photos) stored in R2. Tenant-owned. A replaced or removed image
 * keeps its row with `deleted_at` set; its R2 object is then deleted and `purged_at` set.
 */
export const mediaAssets = sqliteTable(
  'media_assets',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    purpose: text('purpose', { enum: MEDIA_PURPOSES }).notNull(),
    /** tenants/<tenantId>/<branding|menu>/<id>.<ext>; never derived from user input. */
    r2Key: text('r2_key').notNull(),
    contentType: text('content_type', { enum: IMAGE_TYPES }).notNull(),
    byteSize: integer('byte_size', { mode: 'number' }).notNull(),
    width: integer('width', { mode: 'number' }).notNull(),
    height: integer('height', { mode: 'number' }).notNull(),
    sha256: text('sha256').notNull(),
    createdByUserId: text('created_by_user_id').references(() => users.id),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
    deletedAt: integer('deleted_at', { mode: 'number' }),
    /** When the R2 object of a deleted image was removed; NULL until then (retried). */
    purgedAt: integer('purged_at', { mode: 'number' }),
  },
  (t) => [
    uniqueIndex('media_assets_r2_key_unique').on(t.r2Key),
    uniqueIndex('media_assets_id_tenant_unique').on(t.id, t.tenantId),
    index('media_assets_tenant_idx').on(t.tenantId, t.deletedAt),
    check('media_assets_purpose_check', inList(t.purpose, MEDIA_PURPOSES)),
    check('media_assets_content_type_check', inList(t.contentType, IMAGE_TYPES)),
    check(
      'media_assets_key_check',
      sql`${col(t.r2Key)} = 'tenants/' || ${col(t.tenantId)} || '/' ||
        CASE ${col(t.purpose)} WHEN 'menu_item' THEN 'menu' ELSE 'branding' END || '/' || ${col(t.id)} || '.' ||
        CASE ${col(t.contentType)} WHEN 'image/png' THEN 'png' WHEN 'image/jpeg' THEN 'jpg' ELSE 'webp' END`,
    ),
    check(
      'media_assets_size_check',
      sql`${col(t.byteSize)} BETWEEN 1 AND 10485760 AND ${col(t.width)} BETWEEN 1 AND 10000 AND ${col(t.height)} BETWEEN 1 AND 10000`,
    ),
    check(
      'media_assets_sha256_check',
      sql`length(${col(t.sha256)}) = 64 AND ${col(t.sha256)} NOT GLOB '*[^0-9a-f]*'`,
    ),
    check(
      'media_assets_deleted_check',
      sql`(${col(t.deletedAt)} IS NULL AND ${col(t.purgedAt)} IS NULL)
        OR (${col(t.deletedAt)} >= ${col(t.createdAt)} AND (${col(t.purgedAt)} IS NULL OR ${col(t.purgedAt)} >= ${col(t.deletedAt)}))`,
    ),
  ],
);

/**
 * A restaurant's profile and branding: one row per tenant, created on first save. The
 * display name stays in `tenants.name`. `version` increases on every change.
 */
export const tenantProfiles = sqliteTable(
  'tenant_profiles',
  {
    tenantId: text('tenant_id')
      .primaryKey()
      .notNull()
      .references(() => tenants.id),
    legalName: text('legal_name'),
    contactEmail: text('contact_email'),
    contactPhoneE164: text('contact_phone_e164'),
    description: text('description'),
    websiteUrl: text('website_url'),
    primaryColor: text('primary_color').notNull(),
    accentColor: text('accent_color').notNull(),
    fontFamily: text('font_family', { enum: FONT_FAMILIES }).notNull(),
    themeMode: text('theme_mode', { enum: THEME_MODES }).notNull(),
    promoMessage: text('promo_message'),
    logoMediaId: text('logo_media_id'),
    bannerMediaId: text('banner_media_id'),
    version: integer('version', { mode: 'number' }).notNull(),
    ...timestamps(),
  },
  (t) => [
    // An image must belong to the same restaurant.
    foreignKey({
      name: 'tenant_profiles_logo_fk',
      columns: [t.logoMediaId, t.tenantId],
      foreignColumns: [mediaAssets.id, mediaAssets.tenantId],
    }),
    foreignKey({
      name: 'tenant_profiles_banner_fk',
      columns: [t.bannerMediaId, t.tenantId],
      foreignColumns: [mediaAssets.id, mediaAssets.tenantId],
    }),
    check(
      'tenant_profiles_colors_check',
      sql`${col(t.primaryColor)} GLOB '#[0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F]'
        AND ${col(t.accentColor)} GLOB '#[0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F]'`,
    ),
    check('tenant_profiles_font_check', inList(t.fontFamily, FONT_FAMILIES)),
    check('tenant_profiles_theme_check', inList(t.themeMode, THEME_MODES)),
    check(
      'tenant_profiles_text_check',
      sql`(${col(t.legalName)} IS NULL OR length(${col(t.legalName)}) <= 200)
        AND (${col(t.description)} IS NULL OR length(${col(t.description)}) <= 500)
        AND (${col(t.promoMessage)} IS NULL OR length(${col(t.promoMessage)}) <= 140)
        AND (${col(t.websiteUrl)} IS NULL OR (length(${col(t.websiteUrl)}) <= 200
          AND (${col(t.websiteUrl)} LIKE 'https://%' OR ${col(t.websiteUrl)} LIKE 'http://%')))`,
    ),
    check(
      'tenant_profiles_contact_check',
      sql`(${col(t.contactEmail)} IS NULL OR (${col(t.contactEmail)} = lower(${col(t.contactEmail)}) AND ${col(t.contactEmail)} LIKE '%_@_%'))
        AND (${col(t.contactPhoneE164)} IS NULL OR (${col(t.contactPhoneE164)} GLOB '+[1-9]*' AND ${col(t.contactPhoneE164)} NOT GLOB '+*[^0-9]*'))`,
    ),
    check('tenant_profiles_version_check', sql`${col(t.version)} >= 1`),
    check('tenant_profiles_timestamps_check', sql`${col(t.updatedAt)} >= ${col(t.createdAt)}`),
  ],
);

export type MediaAsset = typeof mediaAssets.$inferSelect;
export type NewMediaAsset = typeof mediaAssets.$inferInsert;
export type TenantProfile = typeof tenantProfiles.$inferSelect;
