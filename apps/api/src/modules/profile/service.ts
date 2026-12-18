import {
  DEFAULT_BRANDING,
  IMAGE_TYPES,
  MEDIA_RULES,
  type ImageType,
  type MediaDto,
  MEDIA_LABELS,
  type BrandingPurpose,
  type MediaPurpose,
  type ProfileDto,
  type UpdateProfileInput,
} from '@dinegrid/shared';
import { sql } from 'drizzle-orm';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch } from '../../db/client';
import type { MediaAsset } from '../../db/schema';
import type { TenantDb } from '../../db/tenant';
import { sha256HexBytes } from '../../lib/crypto';
import { errors } from '../../lib/errors';
import { newId } from '../../lib/id';
import { IMAGE_EXTENSIONS, imageInfo } from '../../lib/images';
import { log, serializeError } from '../../lib/log';
import { withoutUndefined } from '../../lib/object';
import { auditEntry, changes, type AuditActor } from '../audit/service';
import { requireUsable } from '../subscriptions/service';
import * as repo from './repo';

const MB = 1024 * 1024;

export function mediaUrl(id: string) {
  return `/api/v1/media/${id}`;
}

function toMediaDto(m: MediaAsset | undefined): MediaDto | null {
  if (!m || m.deletedAt !== null) return null;
  return {
    id: m.id,
    url: mediaUrl(m.id),
    contentType: m.contentType,
    byteSize: m.byteSize,
    width: m.width,
    height: m.height,
  };
}

export async function getProfile(tdb: TenantDb): Promise<ProfileDto> {
  const row = await repo.findProfile(tdb);
  if (!row) throw errors.notFound('Restaurant');
  const p = row.profile;
  const ids = [p?.logoMediaId, p?.bannerMediaId].filter((id): id is string => !!id);
  const media = ids.length > 0 ? await repo.findMedia(tdb, ids) : [];
  const byId = new Map(media.map((m) => [m.id, m]));
  return {
    name: row.tenant.name,
    slug: row.tenant.slug,
    legalName: p?.legalName ?? null,
    contactEmail: p?.contactEmail ?? null,
    contactPhone: p?.contactPhoneE164 ?? null,
    description: p?.description ?? null,
    websiteUrl: p?.websiteUrl ?? null,
    primaryColor: p?.primaryColor ?? DEFAULT_BRANDING.primaryColor,
    accentColor: p?.accentColor ?? DEFAULT_BRANDING.accentColor,
    fontFamily: p?.fontFamily ?? DEFAULT_BRANDING.fontFamily,
    themeMode: p?.themeMode ?? DEFAULT_BRANDING.themeMode,
    promoMessage: p?.promoMessage ?? null,
    logo: toMediaDto(p?.logoMediaId ? byId.get(p.logoMediaId) : undefined),
    banner: toMediaDto(p?.bannerMediaId ? byId.get(p.bannerMediaId) : undefined),
    version: p?.version ?? 0,
    updatedAt: p?.updatedAt ?? null,
  };
}

const STALE = 'Someone else changed the profile; reload and try again';

/** The profile row's values for the first save, from the current (default) profile. */
function createValues(current: ProfileDto): repo.ProfileFields {
  return {
    legalName: current.legalName,
    contactEmail: current.contactEmail,
    contactPhoneE164: current.contactPhone,
    description: current.description,
    websiteUrl: current.websiteUrl,
    primaryColor: current.primaryColor,
    accentColor: current.accentColor,
    fontFamily: current.fontFamily,
    themeMode: current.themeMode,
    promoMessage: current.promoMessage,
  };
}

/**
 * Saves profile and branding fields. `version` must be the one the editor loaded; the
 * check runs inside the batch, so of two concurrent saves from the same version one wins
 * and the other gets 409.
 */
export async function updateProfile(
  tdb: TenantDb,
  input: UpdateProfileInput,
  actor: AuditActor,
  now: number,
) {
  await requireUsable(tdb, now);
  const current = await getProfile(tdb);
  if (input.version !== current.version) throw errors.conflict(STALE);

  const { version, name, contactPhone, ...rest } = input;
  const fields = {
    ...withoutUndefined(rest),
    ...(contactPhone === undefined ? {} : { contactPhoneE164: contactPhone }),
  };
  const before = { ...createValues(current), name: current.name };
  const diff = changes(before, { ...fields, ...(name === undefined ? {} : { name }) });
  if (Object.keys(diff).length === 0) return current;

  await runBatch(tdb.db, [
    batchAssertion(tdb.db, 'profile_version', sql`${repo.versionSql(tdb)} = ${version}`),
    ...(name !== undefined && name !== current.name ? [repo.updateTenantName(tdb, name, now)] : []),
    repo.upsertProfile(tdb, { ...createValues(current), ...fields }, fields, now),
    auditEntry(
      tdb.db,
      actor,
      {
        tenantId: tdb.tenantId,
        action: 'tenant.profile_updated',
        entityType: 'tenant',
        entityId: tdb.tenantId,
        data: { changes: diff },
      },
      now,
    ),
  ]).catch((error: unknown) => {
    if (isBatchAssertionFailure(error)) throw errors.conflict(STALE);
    throw error;
  });
  return getProfile(tdb);
}

/** 422 with one field issue on `file`. */
function invalidFile(message: string) {
  return errors.validation([{ path: 'file', message }]);
}

/**
 * Checks an uploaded image: its bytes must be a PNG, JPEG or WebP of the declared type,
 * within the size and pixel limits for its purpose.
 */
export function checkImage(
  purpose: MediaPurpose,
  declaredType: string | undefined,
  bytes: Uint8Array,
) {
  const rules = MEDIA_RULES[purpose];
  const declared = (declaredType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (!(IMAGE_TYPES as readonly string[]).includes(declared)) {
    throw invalidFile('Upload a PNG, JPEG or WebP image');
  }
  if (bytes.byteLength === 0) throw invalidFile('The file is empty');
  if (bytes.byteLength > rules.maxBytes)
    throw errors.payloadTooLarge(
      `Images for the ${MEDIA_LABELS[purpose]} must be at most ${rules.maxBytes / MB} MB`,
    );
  const info = imageInfo(bytes);
  if (!info) throw invalidFile('This file is not a PNG, JPEG or WebP image');
  if (info.type !== declared) throw invalidFile('The file’s contents do not match its type');
  if (
    info.width < rules.minWidth ||
    info.height < rules.minHeight ||
    info.width > rules.maxWidth ||
    info.height > rules.maxHeight
  ) {
    throw invalidFile(
      `The ${MEDIA_LABELS[purpose]} must be between ${rules.minWidth}×${rules.minHeight} and ${rules.maxWidth}×${rules.maxHeight} pixels`,
    );
  }
  return info as { type: ImageType; width: number; height: number };
}

/**
 * Removes R2 objects of deleted images (this one's predecessors, and any left over by an
 * earlier failure). Best effort: a failure is logged and retried on the next change.
 */
export async function purgeDeleted(
  tdb: TenantDb,
  bucket: R2Bucket,
  now: number,
  requestId: string | null,
) {
  try {
    const rows = await repo.unpurgedMedia(tdb);
    if (rows.length === 0) return;
    await bucket.delete(rows.map((r) => r.r2Key));
    await repo.markPurged(
      tdb,
      rows.map((r) => r.id),
      now,
    );
  } catch (error) {
    log('warn', 'media_purge_failed', {
      requestId,
      tenantId: tdb.tenantId,
      error: serializeError(error),
    });
  }
}

export async function setImage(
  tdb: TenantDb,
  bucket: R2Bucket,
  purpose: BrandingPurpose,
  declaredType: string | undefined,
  bytes: Uint8Array,
  actor: AuditActor & { userId: string },
  now: number,
) {
  const ent = await requireUsable(tdb, now);
  const info = checkImage(purpose, declaredType, bytes);

  // Storage limit (MB) on the plan, checked now and again inside the batch.
  const maxMb = ent.plan.maxStorageMb;
  const used = sql`${repo.storageUsedSql(tdb, purpose)}`;
  if (maxMb !== null) {
    const row = await tdb.db.get<{ n: number }>(sql`SELECT ${used} AS n`);
    const usedBytes = row?.n ?? 0;
    if (usedBytes + bytes.byteLength > maxMb * MB) {
      throw errors.planLimitReached('maxStorageMb', maxMb, Math.ceil(usedBytes / MB));
    }
  }

  const id = newId();
  const media = {
    id,
    purpose,
    r2Key: `tenants/${tdb.tenantId}/branding/${id}.${IMAGE_EXTENSIONS[info.type]}`,
    contentType: info.type,
    byteSize: bytes.byteLength,
    width: info.width,
    height: info.height,
    sha256: await sha256HexBytes(bytes),
    createdByUserId: actor.userId,
    createdAt: now,
    deletedAt: null,
    purgedAt: null,
  };

  // Object first: if the database write then fails, the object is removed again, so the
  // database never points at a missing object.
  await bucket.put(media.r2Key, bytes, {
    httpMetadata: { contentType: info.type },
    customMetadata: { tenantId: tdb.tenantId, mediaId: id, purpose },
    sha256: media.sha256,
  });
  const current = await getProfile(tdb);
  const column = purpose === 'logo' ? 'logoMediaId' : 'bannerMediaId';
  try {
    await runBatch(tdb.db, [
      ...(maxMb === null
        ? []
        : [
            batchAssertion(
              tdb.db,
              'plan_limit:maxStorageMb',
              sql`${used} + ${bytes.byteLength} <= ${maxMb * MB}`,
            ),
          ]),
      repo.insertMedia(tdb, media),
      repo.deleteCurrentMedia(tdb, purpose, now),
      repo.upsertProfile(tdb, { ...createValues(current), [column]: id }, { [column]: id }, now),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'tenant.branding_image_set',
          entityType: 'tenant',
          entityId: tdb.tenantId,
          data: {
            purpose,
            mediaId: id,
            contentType: info.type,
            byteSize: bytes.byteLength,
            width: info.width,
            height: info.height,
          },
        },
        now,
      ),
    ]);
  } catch (error) {
    await bucket.delete(media.r2Key).catch(() => undefined);
    if (isBatchAssertionFailure(error) && maxMb !== null) {
      throw errors.planLimitReached('maxStorageMb', maxMb, maxMb);
    }
    throw error;
  }
  await purgeDeleted(tdb, bucket, now, actor.requestId);
  return getProfile(tdb);
}

/** Removes the logo or banner. Allowed even when the subscription has ended. */
export async function removeImage(
  tdb: TenantDb,
  bucket: R2Bucket,
  purpose: BrandingPurpose,
  actor: AuditActor,
  now: number,
) {
  const current = await getProfile(tdb);
  const existing = purpose === 'logo' ? current.logo : current.banner;
  if (!existing) return current;
  const column = purpose === 'logo' ? 'logoMediaId' : 'bannerMediaId';
  await runBatch(tdb.db, [
    repo.deleteCurrentMedia(tdb, purpose, now),
    repo.upsertProfile(tdb, createValues(current), { [column]: null }, now),
    auditEntry(
      tdb.db,
      actor,
      {
        tenantId: tdb.tenantId,
        action: 'tenant.branding_image_removed',
        entityType: 'tenant',
        entityId: tdb.tenantId,
        data: { purpose, mediaId: existing.id },
      },
      now,
    ),
  ]);
  await purgeDeleted(tdb, bucket, now, actor.requestId);
  return getProfile(tdb);
}
