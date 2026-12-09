import type { BrandingPurpose } from '@dinegrid/shared';
import { eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import {
  mediaAssets,
  tenantProfiles,
  tenants,
  type NewMediaAsset,
  type TenantProfile,
} from '../../db/schema';
import type { TenantDb } from '../../db/tenant';

export function findProfile(tdb: TenantDb) {
  return tdb.db
    .select({ tenant: { name: tenants.name, slug: tenants.slug }, profile: tenantProfiles })
    .from(tenants)
    .leftJoin(tenantProfiles, eq(tenantProfiles.tenantId, tenants.id))
    .where(eq(tenants.id, tdb.tenantId))
    .get();
}

export function findMedia(tdb: TenantDb, ids: string[]) {
  return tdb.db
    .select()
    .from(mediaAssets)
    .where(tdb.scope(mediaAssets.tenantId, inArray(mediaAssets.id, ids)))
    .all();
}

export type ProfileFields = Omit<
  TenantProfile,
  'tenantId' | 'version' | 'createdAt' | 'updatedAt' | 'logoMediaId' | 'bannerMediaId'
>;

/** SQL: the current version, 0 before the first save. */
export function versionSql(tdb: TenantDb) {
  return sql`coalesce((SELECT ${tenantProfiles.version} FROM ${tenantProfiles}
    WHERE ${tenantProfiles.tenantId} = ${tdb.tenantId}), 0)`;
}

/**
 * Creates the row with `create` values or changes `patch` on the existing one, raising
 * `version` by one either way.
 */
export function upsertProfile(
  tdb: TenantDb,
  create: ProfileFields & Partial<Pick<TenantProfile, 'logoMediaId' | 'bannerMediaId'>>,
  patch: Partial<Omit<TenantProfile, 'tenantId' | 'version' | 'createdAt'>>,
  now: number,
) {
  return tdb.db
    .insert(tenantProfiles)
    .values(
      tdb.row<typeof tenantProfiles.$inferInsert>({
        ...create,
        version: 1,
        createdAt: now,
        updatedAt: now,
      }),
    )
    .onConflictDoUpdate({
      target: tenantProfiles.tenantId,
      set: { ...patch, version: sql`${tenantProfiles.version} + 1`, updatedAt: now },
    });
}

export function updateTenantName(tdb: TenantDb, name: string, now: number) {
  return tdb.db.update(tenants).set({ name, updatedAt: now }).where(eq(tenants.id, tdb.tenantId));
}

export function insertMedia(tdb: TenantDb, row: Omit<NewMediaAsset, 'tenantId'>) {
  return tdb.db.insert(mediaAssets).values(tdb.row(row));
}

/** Marks the image currently set for `purpose` (if any) as deleted. Runs in the batch. */
export function deleteCurrentMedia(tdb: TenantDb, purpose: BrandingPurpose, now: number) {
  const column = purpose === 'logo' ? tenantProfiles.logoMediaId : tenantProfiles.bannerMediaId;
  return tdb.db
    .update(mediaAssets)
    .set({ deletedAt: now })
    .where(
      tdb.scope(
        mediaAssets.tenantId,
        isNull(mediaAssets.deletedAt),
        sql`${mediaAssets.id} = (SELECT ${column} FROM ${tenantProfiles} WHERE ${tenantProfiles.tenantId} = ${tdb.tenantId})`,
      ),
    );
}

/** SQL: bytes stored, not counting the image `purpose` that is being replaced. */
export function storageUsedSql(tdb: TenantDb, replacing: BrandingPurpose) {
  return sql`coalesce((SELECT sum(${mediaAssets.byteSize}) FROM ${mediaAssets}
    WHERE ${mediaAssets.tenantId} = ${tdb.tenantId} AND ${mediaAssets.deletedAt} IS NULL
      AND ${mediaAssets.purpose} <> ${replacing}), 0)`;
}

/** Deleted images whose R2 object is still to be removed. */
export function unpurgedMedia(tdb: TenantDb) {
  return tdb.db
    .select({ id: mediaAssets.id, r2Key: mediaAssets.r2Key })
    .from(mediaAssets)
    .where(
      tdb.scope(
        mediaAssets.tenantId,
        isNotNull(mediaAssets.deletedAt),
        isNull(mediaAssets.purgedAt),
      ),
    )
    .limit(20)
    .all();
}

export function markPurged(tdb: TenantDb, ids: string[], now: number) {
  return tdb.db
    .update(mediaAssets)
    .set({ purgedAt: now })
    .where(
      tdb.scope(
        mediaAssets.tenantId,
        inArray(mediaAssets.id, ids),
        isNotNull(mediaAssets.deletedAt),
      ),
    );
}
