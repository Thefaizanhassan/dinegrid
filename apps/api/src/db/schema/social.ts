import { SOCIAL_PLATFORMS, type SocialPlatform } from '@dinegrid/shared';
import { sql } from 'drizzle-orm';
import { check, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { col, inList } from './helpers';
import { users } from './platform';

/**
 * DineGrid's own social media pages (D-254). Platform-wide, not a restaurant's: one row per
 * platform that has a link, shown in the public website's footer.
 */
export const socialLinks = sqliteTable(
  'social_links',
  {
    platform: text('platform').$type<SocialPlatform>().primaryKey().notNull(),
    url: text('url').notNull(),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
    updatedByUserId: text('updated_by_user_id').references(() => users.id),
  },
  (t) => [
    check('social_links_platform_check', inList(t.platform, SOCIAL_PLATFORMS)),
    check(
      'social_links_url_check',
      sql`length(${col(t.url)}) BETWEEN 9 AND 300 AND substr(${col(t.url)}, 1, 8) = 'https://'`,
    ),
  ],
);
