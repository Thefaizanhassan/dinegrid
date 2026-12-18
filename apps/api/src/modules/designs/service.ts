import {
  defaultDesign,
  designContrastIssues,
  normaliseDesign,
  normaliseQrDesign,
  ratioText,
  type GuestDesign,
  type GuestDesignDto,
  type QrDesign,
  type QrDesignDto,
} from '@dinegrid/shared';
import { sql } from 'drizzle-orm';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch } from '../../db/client';
import type { TenantDb } from '../../db/tenant';
import { errors } from '../../lib/errors';
import { auditEntry, type AuditActor } from '../audit/service';
import { getProfile } from '../profile/service';
import { requireUsable } from '../subscriptions/service';
import * as repo from './repo';

const STALE = 'Someone else changed the design; reload and try again';

function parse(json: string | null | undefined): GuestDesign | null {
  if (!json) return null;
  try {
    return normaliseDesign(JSON.parse(json));
  } catch {
    return null;
  }
}

const same = (a: GuestDesign, b: GuestDesign) => JSON.stringify(a) === JSON.stringify(b);

export async function getGuestDesign(tdb: TenantDb): Promise<GuestDesignDto> {
  const row = await repo.findGuestDesign(tdb);
  const published = parse(row?.publishedJson);
  const draft = parse(row?.draftJson) ?? published ?? defaultDesign();
  return {
    draft,
    published,
    // Guests see Classic until the first publish.
    hasChanges: !same(draft, published ?? defaultDesign()),
    version: row?.version ?? 0,
    draftUpdatedAt: row?.draftUpdatedAt ?? null,
    publishedAt: row?.publishedAt ?? null,
  };
}

async function write(tdb: TenantDb, version: number, statements: Parameters<typeof runBatch>[1]) {
  await runBatch(tdb.db, [
    batchAssertion(tdb.db, 'guest_design_version', sql`${repo.guestVersionSql(tdb)} = ${version}`),
    ...statements,
  ]).catch((error: unknown) => {
    if (isBatchAssertionFailure(error)) throw errors.conflict(STALE);
    throw error;
  });
}

/** Saves the draft; guests keep seeing the published design. Not audited (autosave). */
export async function saveDraft(
  tdb: TenantDb,
  input: { version: number; design: GuestDesign },
  userId: string,
  now: number,
) {
  await requireUsable(tdb, now);
  const design = normaliseDesign(input.design);
  await write(tdb, input.version, [repo.saveGuestDraft(tdb, JSON.stringify(design), userId, now)]);
  return getGuestDesign(tdb);
}

/**
 * Puts the draft live. Refused while a colour pair misses its contrast (the guest design
 * system blocks publishing then), so guests never get an unreadable menu.
 */
export async function publish(
  tdb: TenantDb,
  version: number,
  actor: AuditActor & { userId: string },
  now: number,
) {
  await requireUsable(tdb, now);
  const current = await getGuestDesign(tdb);
  if (version !== current.version) throw errors.conflict(STALE);
  const profile = await getProfile(tdb);
  const issues = designContrastIssues(current.draft, profile);
  if (issues.length > 0) {
    throw errors.validation(
      issues.map((i) => ({
        path: `design.colours.${i.fg}`,
        message: `${i.where}: ${ratioText(i.ratio)}, needs ${i.min}:1`,
      })),
    );
  }
  await write(tdb, version, [
    repo.publishGuestDesign(tdb, JSON.stringify(current.draft), actor.userId, now),
    auditEntry(
      tdb.db,
      actor,
      {
        tenantId: tdb.tenantId,
        action: 'tenant.guest_design_published',
        entityType: 'tenant',
        entityId: tdb.tenantId,
        data: { template: current.draft.templateId },
      },
      now,
    ),
  ]);
  return getGuestDesign(tdb);
}

/** Throws the draft away: it goes back to what guests see. */
export async function discardDraft(tdb: TenantDb, version: number, userId: string, now: number) {
  await requireUsable(tdb, now);
  const current = await getGuestDesign(tdb);
  if (version !== current.version) throw errors.conflict(STALE);
  if (!current.hasChanges) return current;
  const back = current.published ?? defaultDesign();
  await write(tdb, version, [repo.saveGuestDraft(tdb, JSON.stringify(back), userId, now)]);
  return getGuestDesign(tdb);
}

export async function getQrDesign(tdb: TenantDb): Promise<QrDesignDto> {
  const row = await repo.findQrDesign(tdb);
  let stored: unknown;
  try {
    stored = row ? JSON.parse(row.settingsJson) : null;
  } catch {
    stored = null;
  }
  return {
    design: normaliseQrDesign(stored),
    version: row?.version ?? 0,
    updatedAt: row?.updatedAt ?? null,
  };
}

/** Saves the QR and stand design; the schema has already refused an unreadable code. */
export async function saveQrDesign(
  tdb: TenantDb,
  input: { version: number; design: QrDesign },
  actor: AuditActor & { userId: string },
  now: number,
) {
  await requireUsable(tdb, now);
  await runBatch(tdb.db, [
    batchAssertion(tdb.db, 'qr_design_version', sql`${repo.qrVersionSql(tdb)} = ${input.version}`),
    repo.saveQrDesign(tdb, JSON.stringify(input.design), actor.userId, now),
    auditEntry(
      tdb.db,
      actor,
      {
        tenantId: tdb.tenantId,
        action: 'tenant.qr_design_updated',
        entityType: 'tenant',
        entityId: tdb.tenantId,
        data: {},
      },
      now,
    ),
  ]).catch((error: unknown) => {
    if (isBatchAssertionFailure(error)) throw errors.conflict(STALE);
    throw error;
  });
  return getQrDesign(tdb);
}
