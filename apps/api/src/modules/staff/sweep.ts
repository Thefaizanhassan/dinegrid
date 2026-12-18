import { sql } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { staffNotifications } from '../../db/schema';

/**
 * Deletes notifications older than `before`, a bounded number at a time, for every
 * restaurant (the minute sweep; D-210). Not tenant data access: a retention rule.
 */
export function purgeNotifications(db: Database, before: number, limit: number) {
  return db.run(sql`DELETE FROM ${staffNotifications} WHERE rowid IN (
    SELECT rowid FROM ${staffNotifications} WHERE ${staffNotifications.createdAt} < ${before}
    LIMIT ${limit})`);
}
