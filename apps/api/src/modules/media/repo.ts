// tenant-scope: platform — public image delivery by id; images are public branding.
import { and, eq, isNull } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { mediaAssets } from '../../db/schema';

export function findPublicMedia(db: Database, id: string) {
  return db
    .select({
      r2Key: mediaAssets.r2Key,
      contentType: mediaAssets.contentType,
      byteSize: mediaAssets.byteSize,
      sha256: mediaAssets.sha256,
    })
    .from(mediaAssets)
    .where(and(eq(mediaAssets.id, id), isNull(mediaAssets.deletedAt)))
    .get();
}
