import {
  FEEDBACK_SUMMARY_WEEKS,
  type FeedbackDto,
  type FeedbackSummaryDto,
  type GuestAfterServiceDto,
  type ReviewSettingsDto,
  type SubmitFeedbackInput,
  type UpdateFeedbackInput,
  type UpdateReviewSettingsInput,
} from '@dinegrid/shared';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import type { Database } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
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
        ...input,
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

const outlets = (ctx: TenantContext) =>
  ctx.membership.allBranches ? null : ctx.membership.branchIds;

const toFeedback = (r: repo.FeedbackRow): FeedbackDto => ({
  id: r.f.id,
  branch: { id: r.f.branchId, name: r.branchName },
  table: r.tableCode ? { code: r.tableCode } : null,
  guestName: r.guestName,
  rating: r.f.rating,
  food: r.f.food,
  service: r.f.service,
  ambience: r.f.ambience,
  kind: r.f.kind,
  message: r.f.message,
  createdAt: r.f.createdAt,
  status: r.f.status,
  note: r.f.note,
  handledBy:
    r.f.handledByUserId && r.handledByName
      ? { userId: r.f.handledByUserId, displayName: r.handledByName }
      : null,
  handledAt: r.f.handledAt,
  version: r.f.version,
});

/** Feedback in the caller's outlets, newest first. */
export async function listFeedback(
  tdb: TenantDb,
  ctx: TenantContext,
  query: repo.FeedbackFilter,
): Promise<FeedbackDto[]> {
  return (await repo.listFeedback(tdb, outlets(ctx), query)).map(toFeedback);
}

/** Follows feedback up: its status and an internal note (Task 6.4, D-239). */
export async function updateFeedback(
  tdb: TenantDb,
  ctx: TenantContext,
  actor: AuditActor & { userId: string },
  id: string,
  input: UpdateFeedbackInput,
  now: number,
): Promise<FeedbackDto> {
  const find = async () => {
    const [row] = isUuid(id) ? await repo.listFeedback(tdb, outlets(ctx), { id, limit: 1 }) : [];
    if (!row) throw errors.notFound('Feedback');
    return row;
  };
  const { f } = await find();
  try {
    await tdb.db.batch([
      batchAssertion(tdb.db, 'feedback_version', repo.feedbackAtSql(tdb, id, input.version)),
      repo.updateFeedback(tdb, id, {
        status: input.status,
        note: input.note,
        handledByUserId: actor.userId,
        handledAt: now,
      }),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'feedback.updated',
          entityType: 'feedback',
          entityId: id,
          data: { from: f.status, to: input.status, noteChanged: f.note !== input.note },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) {
      throw errors.conflict('Someone else changed this feedback. Check it and save again.');
    }
    throw error;
  }
  return toFeedback(await find());
}

const DAY_MS = 86_400_000;

/** Averages and trends over the caller's outlets (Task 6.4). */
export async function feedbackSummary(
  tdb: TenantDb,
  ctx: TenantContext,
  now: number,
): Promise<FeedbackSummaryDto> {
  const scope = outlets(ctx);
  const weekStart = now + 1 - FEEDBACK_SUMMARY_WEEKS * 7 * DAY_MS;
  const [last30, previous30, stars, weeks, open] = await Promise.all([
    repo.figures(tdb, scope, now - 30 * DAY_MS, now + 1),
    repo.figures(tdb, scope, now - 60 * DAY_MS, now - 30 * DAY_MS),
    repo.starCounts(tdb, scope, now - 30 * DAY_MS),
    repo.weekly(tdb, scope, weekStart),
    repo.openComplaints(tdb, scope),
  ]);
  const count = (n: number) => stars.find((s) => s.rating === n)?.count ?? 0;
  const byWeek = new Map(weeks.map((w) => [Number(w.week), w]));
  return {
    last30,
    previous30,
    stars: [count(1), count(2), count(3), count(4), count(5)],
    weeks: Array.from({ length: FEEDBACK_SUMMARY_WEEKS }, (_, i) => ({
      start: weekStart + i * 7 * DAY_MS,
      count: byWeek.get(i)?.count ?? 0,
      averageCenti: byWeek.get(i)?.average ?? null,
    })),
    openComplaints: open?.n ?? 0,
  };
}
