import {
  SOCIAL_PLATFORMS,
  type AdminSocialLinkDto,
  type SocialLinkDto,
  type SocialLinksInput,
} from '@dinegrid/shared';
import { eq, inArray } from 'drizzle-orm';
import { runBatch, type Database } from '../../db/client';
import { socialLinks, users } from '../../db/schema';
import { auditEntry, type AuditActor } from '../audit/service';

/** DineGrid's social media links (D-254): platform-wide, read by anyone, set by the Super Admin. */

export async function adminLinks(db: Database): Promise<AdminSocialLinkDto[]> {
  const rows = await db
    .select({ link: socialLinks, by: users.displayName })
    .from(socialLinks)
    .leftJoin(users, eq(users.id, socialLinks.updatedByUserId))
    .all();
  return SOCIAL_PLATFORMS.flatMap((platform) => {
    const row = rows.find((r) => r.link.platform === platform);
    if (!row) return [];
    const { url, updatedAt } = row.link;
    return [{ platform, url, updatedAt, updatedByName: row.by }];
  });
}

/** What the public website shows: only the links, in a fixed order. */
export async function publicLinks(db: Database): Promise<SocialLinkDto[]> {
  const rows = await db.select().from(socialLinks).all();
  return SOCIAL_PLATFORMS.flatMap((platform) => {
    const row = rows.find((r) => r.platform === platform);
    return row ? [{ platform, url: row.url }] : [];
  });
}

/** Sets the links given and takes off those given as null. */
export async function setLinks(
  db: Database,
  input: SocialLinksInput,
  now: number,
  actor: AuditActor,
): Promise<AdminSocialLinkDto[]> {
  const before = await db.select().from(socialLinks).all();
  const changes: Record<string, { from: string | null; to: string | null }> = {};
  for (const platform of SOCIAL_PLATFORMS) {
    const to = input[platform];
    if (to === undefined) continue;
    const from = before.find((r) => r.platform === platform)?.url ?? null;
    if (from !== to) changes[platform] = { from, to };
  }
  const changed = SOCIAL_PLATFORMS.filter((p) => p in changes);
  if (changed.length === 0) return adminLinks(db);

  const removed = changed.filter((p) => !input[p]);
  const writes = changed.flatMap((platform) => {
    const url = input[platform];
    if (!url) return [];
    const set = { url, updatedAt: now, updatedByUserId: actor.userId };
    return [
      db
        .insert(socialLinks)
        .values({ platform, ...set })
        .onConflictDoUpdate({ target: socialLinks.platform, set }),
    ];
  });
  await runBatch(db, [
    ...writes,
    ...(removed.length
      ? [db.delete(socialLinks).where(inArray(socialLinks.platform, removed))]
      : []),
    auditEntry(
      db,
      actor,
      {
        tenantId: null,
        action: 'social.links_set',
        // The website's own content is logged together with the legal pages.
        entityType: 'legal_page',
        entityId: 'social_links',
        data: { changes },
      },
      now,
    ),
  ]);
  return adminLinks(db);
}
