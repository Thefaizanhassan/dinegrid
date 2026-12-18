import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { timestamps } from './helpers';
import { tenants, users } from './platform';

/**
 * Guest-menu design (D-208): one row per restaurant. `draft_json` is what the owner is
 * working on; `published_json` is what guests see (null until the first publish). Both
 * hold a `GuestDesign` and are read through `normaliseDesign`, so a template removed later
 * falls back to Classic instead of breaking the menu.
 */
export const guestMenuDesigns = sqliteTable('guest_menu_designs', {
  tenantId: text('tenant_id')
    .primaryKey()
    .notNull()
    .references(() => tenants.id),
  draftJson: text('draft_json').notNull(),
  publishedJson: text('published_json'),
  version: integer('version', { mode: 'number' }).notNull(),
  draftUpdatedAt: integer('draft_updated_at', { mode: 'number' }),
  draftUpdatedByUserId: text('draft_updated_by_user_id').references(() => users.id),
  publishedAt: integer('published_at', { mode: 'number' }),
  publishedByUserId: text('published_by_user_id').references(() => users.id),
  ...timestamps(),
});
export type GuestMenuDesignRow = typeof guestMenuDesigns.$inferSelect;

/** QR code and table-stand design (D-208): one row per restaurant, a `QrDesign` as JSON. */
export const qrDesigns = sqliteTable('qr_designs', {
  tenantId: text('tenant_id')
    .primaryKey()
    .notNull()
    .references(() => tenants.id),
  settingsJson: text('settings_json').notNull(),
  version: integer('version', { mode: 'number' }).notNull(),
  updatedByUserId: text('updated_by_user_id').references(() => users.id),
  ...timestamps(),
});
