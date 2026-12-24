import {
  couponDiscount,
  couponTerms,
  COUPONS_MAX,
  DEFAULT_LOYALTY,
  maskPhone,
  maxRedeemable,
  nextTier,
  tierFor,
  type BillCustomerDto,
  type BillOfferDto,
  type CouponDto,
  type CouponStatus,
  type CreateCouponInput,
  type CustomerPointsDto,
  type GuestOffersDto,
  type LoyaltySettingsDto,
  type OfferInput,
  type OfferQuoteDto,
  type UpdateCouponInput,
  type UpdateLoyaltySettingsInput,
} from '@dinegrid/shared';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch, type Database } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import type { Coupon } from '../../db/schema';
import { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import { authorize } from '../../middleware/permissions';
import { auditEntry, changes, type AuditActor } from '../audit/service';
import * as branchRepo from '../branches/repo';
import * as customerRepo from '../customers/repo';
import { requireActive } from '../dining/service';
import { planIncludes, requireFeature } from '../subscriptions/service';
import * as repo from './repo';

/**
 * Loyalty points and coupons (Tasks 6.2 and 6.3, D-237 and D-238), behind the plan feature
 * `loyalty`. Settings and coupons are for the whole restaurant (`promotion.manage`). What
 * they take off a bill is worked out here, from the database, and checked once more inside
 * the batch that issues the bill.
 */

// ---------------------------------------------------------------- settings

export async function settingsOf(tdb: TenantDb): Promise<LoyaltySettingsDto> {
  const row = await repo.findSettings(tdb);
  if (!row) return { ...DEFAULT_LOYALTY, version: null, updatedAt: null };
  return {
    enabled: row.enabled,
    pointsPer100: row.pointsPer100,
    pointValueMinor: row.pointValueMinor,
    minRedeemPoints: row.minRedeemPoints,
    maxRedeemBps: row.maxRedeemBps,
    tiers: row.tiers,
    version: row.version,
    updatedAt: row.updatedAt,
  };
}

async function promotions(tdb: TenantDb, ctx: TenantContext, now: number) {
  await requireFeature(tdb, now, 'loyalty');
  authorize(ctx, 'promotion.manage');
}

export async function getSettings(tdb: TenantDb, ctx: TenantContext, now: number) {
  await promotions(tdb, ctx, now);
  return settingsOf(tdb);
}

export async function saveSettings(
  tdb: TenantDb,
  ctx: TenantContext,
  input: UpdateLoyaltySettingsInput,
  now: number,
  actor: AuditActor,
): Promise<LoyaltySettingsDto> {
  await promotions(tdb, ctx, now);
  const userId = actor.userId;
  if (!userId) throw errors.forbidden();
  const { version, ...next } = input;
  const before = await settingsOf(tdb);
  try {
    await runBatch(tdb.db, [
      batchAssertion(tdb.db, 'loyalty_settings_version', repo.settingsAtVersionSql(tdb, version)),
      repo.saveSettings(tdb, { ...next, updatedAt: now, updatedByUserId: userId }),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'loyalty.settings_updated',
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

// ---------------------------------------------------------------- coupons

const toCoupon = ({
  c,
  uses,
  discountMinor,
}: Awaited<ReturnType<typeof repo.listCoupons>>[number]): CouponDto => ({
  id: c.id,
  code: c.code,
  description: c.description,
  kind: c.kind,
  percentBps: c.percentBps,
  amountMinor: c.amountMinor,
  maxDiscountMinor: c.maxDiscountMinor,
  minSubtotalMinor: c.minSubtotalMinor,
  startsAt: c.startsAt,
  endsAt: c.endsAt,
  totalLimit: c.totalLimit,
  perCustomerLimit: c.perCustomerLimit,
  branchIds: c.branchIds,
  showToGuests: c.showToGuests,
  status: c.status,
  version: c.version,
  uses: Number(uses),
  discountMinor: Number(discountMinor),
  createdAt: c.createdAt,
});

export async function listCoupons(
  tdb: TenantDb,
  ctx: TenantContext,
  status: CouponStatus,
  now: number,
): Promise<CouponDto[]> {
  await promotions(tdb, ctx, now);
  return (await repo.listCoupons(tdb, status)).map(toCoupon);
}

async function couponOf(tdb: TenantDb, id: string): Promise<Coupon> {
  const row = isUuid(id) ? await repo.findCoupon(tdb, id) : undefined;
  if (!row) throw errors.notFound('Coupon');
  return row;
}

async function couponDto(tdb: TenantDb, id: string): Promise<CouponDto> {
  const { status } = await couponOf(tdb, id);
  const row = (await repo.listCoupons(tdb, status)).find((r) => r.c.id === id);
  if (!row) throw errors.notFound('Coupon');
  return toCoupon(row);
}

/** Only the restaurant's own outlets may be named; ids from anywhere else are refused. */
async function checkBranches(tdb: TenantDb, branchIds: string[] | null) {
  if (branchIds === null) return;
  const own = new Set((await branchRepo.listBranches(tdb, 'all')).map((b) => b.id));
  if (branchIds.some((id) => !own.has(id))) {
    throw errors.validation([{ path: 'branchIds', message: 'Choose your own outlets' }]);
  }
}

const couponAudit = (
  tdb: TenantDb,
  actor: AuditActor,
  action: 'coupon.created' | 'coupon.updated' | 'coupon.archived' | 'coupon.restored',
  id: string,
  data: Record<string, unknown>,
  now: number,
) =>
  auditEntry(
    tdb.db,
    actor,
    { tenantId: tdb.tenantId, action, entityType: 'coupon', entityId: id, data },
    now,
  );

export async function createCoupon(
  tdb: TenantDb,
  ctx: TenantContext,
  input: CreateCouponInput,
  now: number,
  actor: AuditActor,
): Promise<CouponDto> {
  await promotions(tdb, ctx, now);
  await checkBranches(tdb, input.branchIds);
  await roomForCoupon(tdb);
  const id = newId();
  try {
    await runBatch(tdb.db, [
      repo.insertCoupon(tdb, { id, ...input, status: 'active', createdAt: now, updatedAt: now }),
      couponAudit(tdb, actor, 'coupon.created', id, { code: input.code }, now),
    ]);
  } catch (error) {
    if (isUniqueViolation(error, 'coupons.code')) {
      throw errors.validation([
        { path: 'code', message: 'You already have a coupon with this code (maybe archived)' },
      ]);
    }
    throw error;
  }
  return couponDto(tdb, id);
}

async function roomForCoupon(tdb: TenantDb) {
  if ((await repo.countActiveCoupons(tdb)) >= COUPONS_MAX) {
    throw errors.conflict(
      `A restaurant can have at most ${COUPONS_MAX} coupons. Archive some first.`,
    );
  }
}

const couponMoved = () =>
  errors.conflict('Someone else changed this coupon. Check it and save again.');

async function changeCoupon(
  tdb: TenantDb,
  coupon: Coupon,
  version: number,
  set: Parameters<typeof repo.updateCoupon>[2],
  audit: ReturnType<typeof couponAudit>,
) {
  try {
    await runBatch(tdb.db, [
      batchAssertion(tdb.db, 'coupon_version', repo.couponAtSql(tdb, coupon.id, version)),
      repo.updateCoupon(tdb, coupon.id, set),
      audit,
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) throw couponMoved();
    throw error;
  }
  return couponDto(tdb, coupon.id);
}

export async function updateCoupon(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  input: UpdateCouponInput,
  now: number,
  actor: AuditActor,
): Promise<CouponDto> {
  await promotions(tdb, ctx, now);
  const coupon = await couponOf(tdb, id);
  if (coupon.status !== 'active') throw errors.conflict('Restore this coupon first');
  await checkBranches(tdb, input.branchIds);
  const { version, ...next } = input;
  const diff = changes(coupon as unknown as typeof next, next);
  return changeCoupon(
    tdb,
    coupon,
    version,
    { ...next, updatedAt: now },
    couponAudit(tdb, actor, 'coupon.updated', id, { code: coupon.code, changes: diff }, now),
  );
}

export async function setCouponStatus(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  status: CouponStatus,
  now: number,
  actor: AuditActor,
): Promise<CouponDto> {
  await promotions(tdb, ctx, now);
  const coupon = await couponOf(tdb, id);
  if (coupon.status === status) return couponDto(tdb, id);
  if (status === 'active') await roomForCoupon(tdb);
  const action = status === 'active' ? 'coupon.restored' : 'coupon.archived';
  return changeCoupon(
    tdb,
    coupon,
    coupon.version,
    { status, updatedAt: now },
    couponAudit(tdb, actor, action, id, { code: coupon.code }, now),
  );
}

// ---------------------------------------------------------------- offers on a bill

const invalid = (path: string, message: string) => errors.validation([{ path, message }]);

export type Offer = {
  quote: OfferQuoteDto;
  customerId: string | null;
  coupon: Coupon | null;
  /** The rate this bill would earn at; 0 when no programme runs. */
  pointsPer100: number;
  earnPercent: number;
};

/**
 * What a customer, a coupon and points mean for a bill of one outlet whose items come to
 * `subtotalMinor`; null when none was given. Refuses with the reason, in words staff can
 * pass on. The coupon comes first, then points on what it leaves.
 */
export async function quoteOffer(
  tdb: TenantDb,
  branchId: string,
  subtotalMinor: number,
  input: OfferInput,
  now: number,
): Promise<Offer | null> {
  if (input.customerId === null && input.couponCode === null && input.redeemPoints === 0) {
    return null;
  }
  await requireFeature(tdb, now, 'loyalty');
  const [customer, found, settings] = await Promise.all([
    input.customerId === null
      ? Promise.resolve(undefined)
      : customerRepo.findCustomer(tdb, input.customerId),
    input.couponCode === null
      ? Promise.resolve(undefined)
      : repo.findCouponByCode(tdb, input.couponCode),
    settingsOf(tdb),
  ]);
  if (input.customerId !== null && !customer) {
    throw invalid('customerId', 'This customer is no longer there. Choose the customer again.');
  }

  let coupon: Coupon | null = null;
  let couponMinor = 0;
  if (input.couponCode !== null) {
    if (!found || found.status !== 'active') {
      throw invalid('couponCode', 'There is no coupon with this code');
    }
    await checkCoupon(tdb, found, branchId, subtotalMinor, customer?.id ?? null, now);
    coupon = found;
    couponMinor = couponDiscount(found, subtotalMinor);
  }

  const maxPoints = customer
    ? maxRedeemable(settings, customer.points, subtotalMinor, couponMinor)
    : 0;
  const points = input.redeemPoints;
  if (points > 0) {
    if (!settings.enabled) throw invalid('redeemPoints', 'Points are not in use');
    if (!customer) throw invalid('redeemPoints', 'Choose the customer first');
    if (points > customer.points) {
      throw invalid('redeemPoints', `This customer has ${customer.points} points`);
    }
    if (points < settings.minRedeemPoints) {
      throw invalid('redeemPoints', `Use at least ${settings.minRedeemPoints} points`);
    }
    if (points > maxPoints) {
      throw invalid(
        'redeemPoints',
        maxPoints > 0
          ? `At most ${maxPoints} points can be used on this bill`
          : 'This bill is too small to use points on',
      );
    }
  }
  const pointsMinor = points * settings.pointValueMinor;
  const tier =
    customer && settings.enabled
      ? tierFor(settings.tiers, await repo.spentBy(tdb, customer.id))
      : null;
  return {
    customerId: customer?.id ?? null,
    coupon,
    pointsPer100: settings.enabled ? settings.pointsPer100 : 0,
    earnPercent: tier?.earnPercent ?? 100,
    quote: {
      coupon: coupon ? { code: coupon.code, discountMinor: couponMinor } : null,
      points: { redeemed: points, discountMinor: pointsMinor },
      maxPoints,
      minPoints: settings.minRedeemPoints,
      pointValueMinor: settings.pointValueMinor,
      discountMinor: couponMinor + pointsMinor,
    },
  };
}

async function checkCoupon(
  tdb: TenantDb,
  c: Coupon,
  branchId: string,
  subtotalMinor: number,
  customerId: string | null,
  now: number,
) {
  const refuse = (message: string) => invalid('couponCode', message);
  if (c.startsAt !== null && now < c.startsAt) throw refuse('This coupon has not started yet');
  if (c.endsAt !== null && now > c.endsAt) throw refuse('This coupon has ended');
  if (c.branchIds !== null && !c.branchIds.includes(branchId)) {
    throw refuse('This coupon does not work at this outlet');
  }
  if (subtotalMinor < c.minSubtotalMinor) {
    throw refuse(`The items must come to at least ₹${c.minSubtotalMinor / 100} for this coupon`);
  }
  if (c.perCustomerLimit !== null && customerId === null) {
    throw refuse('This coupon is limited per customer: choose the customer first');
  }
  const uses = await repo.couponUses(tdb, c.id, customerId);
  if (c.totalLimit !== null && uses.total >= c.totalLimit) {
    throw refuse('This coupon has been used as often as it can be');
  }
  if (c.perCustomerLimit !== null && uses.mine >= c.perCustomerLimit) {
    throw refuse('This customer has already used this coupon');
  }
}

/** The discount line of a bill with offers: "Coupon WELCOME10, 200 points". */
export function offerReason({ quote }: Offer): string {
  return [
    quote.coupon ? `Coupon ${quote.coupon.code}` : null,
    quote.points.redeemed > 0 ? `${quote.points.redeemed} points` : null,
  ]
    .filter((p) => p !== null)
    .join(', ');
}

/** What must still hold as the bill is issued. */
export function offerGuards(tdb: TenantDb, offer: Offer) {
  const { coupon, customerId, quote } = offer;
  return [
    ...(coupon
      ? [batchAssertion(tdb.db, 'coupon_usable', repo.couponUsableSql(tdb, coupon, customerId))]
      : []),
    ...(customerId !== null
      ? [
          batchAssertion(
            tdb.db,
            'customer_points',
            // With no points used this only checks the customer is still there.
            repo.hasPointsSql(tdb, customerId, quote.points.redeemed || Number.MIN_SAFE_INTEGER),
          ),
        ]
      : []),
  ];
}

/** Written right after the bill, in its batch. */
export function offerRows(
  tdb: TenantDb,
  offer: Offer,
  billId: string,
  userId: string,
  now: number,
) {
  const { coupon, customerId, quote } = offer;
  return [
    ...(customerId !== null
      ? [
          repo.insertBillCustomer(tdb, {
            billId,
            customerId,
            pointsPer100: offer.pointsPer100,
            earnPercent: offer.earnPercent,
            createdAt: now,
          }),
        ]
      : []),
    ...(coupon && quote.coupon
      ? [
          repo.insertRedemption(tdb, {
            billId,
            couponId: coupon.id,
            customerId,
            discountMinor: quote.coupon.discountMinor,
            createdAt: now,
          }),
        ]
      : []),
    ...(customerId !== null && quote.points.redeemed > 0
      ? repo.addPoints(
          tdb,
          {
            id: newId(),
            customerId,
            kind: 'redeem',
            points: -quote.points.redeemed,
            billId,
            reason: null,
            userId,
          },
          now,
        )
      : []),
  ];
}

type CustomerFigures = {
  id: string;
  name: string | null;
  phone: string;
  points: number;
};

/** A customer for the Bills screen: enough to recognise them, never the full number. */
export async function billCustomer(tdb: TenantDb, c: CustomerFigures): Promise<BillCustomerDto> {
  const [visits, spent, settings] = await Promise.all([
    customerRepo.countVisits(tdb, c.id),
    repo.spentBy(tdb, c.id),
    settingsOf(tdb),
  ]);
  return {
    id: c.id,
    name: c.name,
    phoneMasked: maskPhone(c.phone),
    visits: visits?.n ?? 0,
    points: c.points,
    tier: settings.enabled ? (tierFor(settings.tiers, spent)?.name ?? null) : null,
  };
}

/** The Phase 6 part of a sitting's billing: null when the plan does not include it. */
export async function sessionOffers(
  tdb: TenantDb,
  diningSessionId: string,
  billIds: string[],
  now: number,
): Promise<{ guests: BillCustomerDto[]; bills: BillOfferDto[] } | null> {
  if (!(await planIncludes(tdb, now, 'loyalty'))) return null;
  const [guests, rows] = await Promise.all([
    customerRepo.customersAtTable(tdb, diningSessionId),
    repo.offersOfBills(tdb, billIds),
  ]);
  return {
    guests: await Promise.all(guests.map((c) => billCustomer(tdb, c))),
    bills: rows.map((r) => ({
      billId: r.billId,
      customer:
        r.customerId !== null && r.phone !== null
          ? { id: r.customerId, name: r.name, phoneMasked: maskPhone(r.phone) }
          : null,
      couponCode: r.couponCode,
      pointsRedeemed: Math.max(-Number(r.used), 0),
      pointsEarned: Number(r.earned),
    })),
  };
}

// ---------------------------------------------------------------- guests

/** A verified customer's points for their own phone; null when no programme runs. */
export async function customerPoints(
  tdb: TenantDb,
  customer: { id: string; points: number },
  now: number,
): Promise<CustomerPointsDto | null> {
  const [settings, included, spent] = await Promise.all([
    settingsOf(tdb),
    planIncludes(tdb, now, 'loyalty'),
    repo.spentBy(tdb, customer.id),
  ]);
  if (!settings.enabled || !included) return null;
  return {
    balance: customer.points,
    worthMinor: Math.max(customer.points, 0) * settings.pointValueMinor,
    pointsPer100: settings.pointsPer100,
    minRedeemPoints: settings.minRedeemPoints,
    tier: tierFor(settings.tiers, spent)?.name ?? null,
    next: nextTier(settings.tiers, spent),
  };
}

/** The coupons shown to guests at this outlet now, and how points work. */
export async function guestOffers(
  db: Database,
  token: string | undefined,
  now: number,
): Promise<GuestOffersDto> {
  const row = await requireActive(db, token, now);
  const tdb = new TenantDb(db, row.guest.tenantId);
  if (!(await planIncludes(tdb, now, 'loyalty'))) return { coupons: [], loyalty: null };
  const [list, settings] = await Promise.all([repo.listCoupons(tdb, 'active'), settingsOf(tdb)]);
  return {
    coupons: list
      .filter(
        ({ c, uses }) =>
          c.showToGuests &&
          (c.startsAt === null || now >= c.startsAt) &&
          (c.endsAt === null || now <= c.endsAt) &&
          (c.branchIds === null || c.branchIds.includes(row.dining.branchId)) &&
          (c.totalLimit === null || Number(uses) < c.totalLimit),
      )
      .map(({ c }) => ({ code: c.code, description: c.description, terms: couponTerms(c) })),
    loyalty: settings.enabled
      ? {
          pointsPer100: settings.pointsPer100,
          pointValueMinor: settings.pointValueMinor,
          minRedeemPoints: settings.minRedeemPoints,
        }
      : null,
  };
}
