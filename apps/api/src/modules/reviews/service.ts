import type {
  FeedbackDto,
  GuestAfterServiceDto,
  ReviewSettingsDto,
  SubmitFeedbackInput,
  UpdateReviewSettingsInput,
} from '@dinegrid/shared';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import type { Database } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { errors } from '../../lib/errors';
import { newId } from '../../lib/id';
import * as rateLimit from '../../lib/rate-limit';
import { MINUTE_MS } from '../../lib/time';
import { auditEntry, changes, type AuditActor } from '../audit/service';
import { requireActive } from '../dining/service';
import * as repo from './repo';

/**
 * Reviews and feedback after service (D-228). The restaurant turns the section on and sets
 * its links; guests see it once their table's bill is issued, with a feedback form (one
 * per guest per sitting). Managers read the feedback per outlet.
 */

/** Feedback sent from one IP address (each guest can send once; this stops noisy probing). */
export const FEEDBACK_IP_RULE = { limit: 20, windowMs: 15 * MINUTE_MS };

const EMPTY: ReviewSettingsDto = {
  enabled: false,
  googleReviewUrl: null,
  instagramUrl: null,
  links: [],
  version: null,
  updatedAt: null,
};

export async function settingsOf(tdb: TenantDb): Promise<ReviewSettingsDto> {
  const row = await repo.findSettings(tdb);
  if (!row) return EMPTY;
  return {
    enabled: row.enabled,
    googleReviewUrl: row.googleReviewUrl,
    instagramUrl: row.instagramUrl,
    links: row.links,
    version: row.version,
    updatedAt: row.updatedAt,
  };
}

export async function saveSettings(
  tdb: TenantDb,
  actor: AuditActor & { userId: string },
  input: UpdateReviewSettingsInput,
  now: number,
): Promise<ReviewSettingsDto> {
  const before = await settingsOf(tdb);
  const next = {
    enabled: input.enabled,
    googleReviewUrl: input.googleReviewUrl,
    instagramUrl: input.instagramUrl,
    links: input.links,
  };
  if (next.enabled && !next.googleReviewUrl && !next.instagramUrl && next.links.length === 0) {
    throw errors.validation([
      { path: 'googleReviewUrl', message: 'Add at least one link before turning this on' },
    ]);
  }
  try {
    await tdb.db.batch([
      batchAssertion(
        tdb.db,
        'review_settings_version',
        repo.settingsAtVersionSql(tdb, input.version),
      ),
      repo.saveSettings(tdb, { ...next, updatedAt: now, updatedByUserId: actor.userId }),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'reviews.settings_updated',
          entityType: 'tenant',
          entityId: tdb.tenantId,
          data: { changes: changes(before, next) },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) {
      throw errors.conflict('Someone else changed these settings. Check them and save again.');
    }
    throw error;
  }
  return settingsOf(tdb);
}

/** What the guest app shows after service, for the guest behind the cookie. */
export async function afterService(
  db: Database,
  token: string | undefined,
  now: number,
): Promise<GuestAfterServiceDto> {
  const row = await requireActive(db, token, now);
  const tdb = new TenantDb(db, row.guest.tenantId);
  const [served, settings, given] = await Promise.all([
    repo.sittingHasBill(tdb, row.dining.id),
    repo.findSettings(tdb),
    repo.feedbackOfGuest(tdb, row.guest.id),
  ]);
  const on = served && settings?.enabled === true;
  return {
    served,
    section: on
      ? {
          googleReviewUrl: settings.googleReviewUrl,
          instagramUrl: settings.instagramUrl,
          links: settings.links,
        }
      : null,
    feedbackGiven: given !== undefined,
  };
}

export async function submitFeedback(
  deps: { db: Database; d1: D1Database; now: number; ip: string },
  token: string | undefined,
  input: SubmitFeedbackInput,
): Promise<GuestAfterServiceDto> {
  const { db, d1, now } = deps;
  await rateLimit.enforce(d1, `feedback:ip:${deps.ip}`, FEEDBACK_IP_RULE, now);
  const row = await requireActive(db, token, now);
  const tdb = new TenantDb(db, row.guest.tenantId);
  const [served, settings] = await Promise.all([
    repo.sittingHasBill(tdb, row.dining.id),
    repo.findSettings(tdb),
  ]);
  if (!settings?.enabled) throw errors.forbidden('This restaurant is not taking feedback here');
  if (!served) throw errors.conflict('Feedback opens once your bill is ready');
  try {
    await tdb.db.batch([
      repo.insertFeedback(tdb, {
        id: newId(),
        branchId: row.dining.branchId,
        diningSessionId: row.dining.id,
        guestSessionId: row.guest.id,
        rating: input.rating,
        message: input.message,
        createdAt: now,
      }),
    ]);
  } catch (error) {
    if (isUniqueViolation(error, 'guest_feedback.guest_session_id')) {
      throw errors.conflict('Thank you, we already have your feedback');
    }
    throw error;
  }
  return afterService(db, token, now);
}

/** Feedback in the caller's outlets, newest first. */
export async function listFeedback(
  tdb: TenantDb,
  ctx: TenantContext,
  query: { limit: number; before: number | null },
): Promise<FeedbackDto[]> {
  const rows = await repo.listFeedback(
    tdb,
    ctx.membership.allBranches ? null : ctx.membership.branchIds,
    query.limit,
    query.before,
  );
  return rows.map((r) => ({
    id: r.f.id,
    branch: { id: r.f.branchId, name: r.branchName },
    table: r.tableCode ? { code: r.tableCode } : null,
    guestName: r.guestName,
    rating: r.f.rating,
    message: r.f.message,
    createdAt: r.f.createdAt,
  }));
}
