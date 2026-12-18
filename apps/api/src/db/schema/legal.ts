import { LEGAL_FIELD_KEYS, LEGAL_SLUGS, type LegalField, type LegalSlug } from '@dinegrid/shared';
import { sql } from 'drizzle-orm';
import { check, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { col, inList } from './helpers';
import { users } from './platform';

/**
 * Legal and information pages (D-219). Platform-wide, not a restaurant's: a page without a
 * row is shown with DineGrid's starting text; a row is the Super Admin's edited version.
 */
export const legalPages = sqliteTable(
  'legal_pages',
  {
    slug: text('slug').$type<LegalSlug>().primaryKey().notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
    updatedByUserId: text('updated_by_user_id').references(() => users.id),
  },
  (t) => [
    check('legal_pages_slug_check', inList(t.slug, LEGAL_SLUGS)),
    check(
      'legal_pages_check',
      sql`length(${col(t.title)}) BETWEEN 1 AND 120 AND length(${col(t.body)}) BETWEEN 1 AND 60000`,
    ),
  ],
);

/** The operator's details that fill `{{key}}` in the pages. */
export const legalDetails = sqliteTable(
  'legal_details',
  {
    key: text('key').$type<LegalField>().primaryKey().notNull(),
    value: text('value').notNull(),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
    updatedByUserId: text('updated_by_user_id').references(() => users.id),
  },
  (t) => [
    check('legal_details_key_check', inList(t.key, LEGAL_FIELD_KEYS)),
    check('legal_details_value_check', sql`length(${col(t.value)}) BETWEEN 1 AND 300`),
  ],
);
