import { eq, sql } from 'drizzle-orm';
import { guestMenuDesigns, qrDesigns } from '../../db/schema';
import type { TenantDb } from '../../db/tenant';

export function findGuestDesign(tdb: TenantDb) {
  return tdb.db
    .select()
    .from(guestMenuDesigns)
    .where(eq(guestMenuDesigns.tenantId, tdb.tenantId))
    .get();
}

/** SQL: the guest design's current version, 0 before the first save. */
export function guestVersionSql(tdb: TenantDb) {
  return sql`coalesce((SELECT ${guestMenuDesigns.version} FROM ${guestMenuDesigns}
    WHERE ${guestMenuDesigns.tenantId} = ${tdb.tenantId}), 0)`;
}

/** Saves the draft (creating the row on the first save), raising the version by one. */
export function saveGuestDraft(tdb: TenantDb, draftJson: string, userId: string, now: number) {
  return tdb.db
    .insert(guestMenuDesigns)
    .values(
      tdb.row<typeof guestMenuDesigns.$inferInsert>({
        draftJson,
        publishedJson: null,
        version: 1,
        draftUpdatedAt: now,
        draftUpdatedByUserId: userId,
        createdAt: now,
        updatedAt: now,
      }),
    )
    .onConflictDoUpdate({
      target: guestMenuDesigns.tenantId,
      set: {
        draftJson,
        draftUpdatedAt: now,
        draftUpdatedByUserId: userId,
        version: sql`${guestMenuDesigns.version} + 1`,
        updatedAt: now,
      },
    });
}

/** Makes `json` both the draft and what guests see. */
export function publishGuestDesign(tdb: TenantDb, json: string, userId: string, now: number) {
  return tdb.db
    .insert(guestMenuDesigns)
    .values(
      tdb.row<typeof guestMenuDesigns.$inferInsert>({
        draftJson: json,
        publishedJson: json,
        version: 1,
        draftUpdatedAt: now,
        draftUpdatedByUserId: userId,
        publishedAt: now,
        publishedByUserId: userId,
        createdAt: now,
        updatedAt: now,
      }),
    )
    .onConflictDoUpdate({
      target: guestMenuDesigns.tenantId,
      set: {
        draftJson: json,
        publishedJson: json,
        publishedAt: now,
        publishedByUserId: userId,
        version: sql`${guestMenuDesigns.version} + 1`,
        updatedAt: now,
      },
    });
}

export function findQrDesign(tdb: TenantDb) {
  return tdb.db.select().from(qrDesigns).where(eq(qrDesigns.tenantId, tdb.tenantId)).get();
}

export function qrVersionSql(tdb: TenantDb) {
  return sql`coalesce((SELECT ${qrDesigns.version} FROM ${qrDesigns}
    WHERE ${qrDesigns.tenantId} = ${tdb.tenantId}), 0)`;
}

export function saveQrDesign(tdb: TenantDb, json: string, userId: string, now: number) {
  return tdb.db
    .insert(qrDesigns)
    .values(
      tdb.row<typeof qrDesigns.$inferInsert>({
        settingsJson: json,
        version: 1,
        updatedByUserId: userId,
        createdAt: now,
        updatedAt: now,
      }),
    )
    .onConflictDoUpdate({
      target: qrDesigns.tenantId,
      set: {
        settingsJson: json,
        updatedByUserId: userId,
        version: sql`${qrDesigns.version} + 1`,
        updatedAt: now,
      },
    });
}
