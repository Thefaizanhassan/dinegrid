import { describe, expect, it } from 'vitest';
import {
  adjustPointsSchema,
  couponCodeSchema,
  couponDiscount,
  couponTerms,
  createCouponSchema,
  createCustomerSchema,
  DEFAULT_LOYALTY,
  issueBillSchema,
  maxRedeemable,
  nextTier,
  pointsEarned,
  segmentsOf,
  submitFeedbackSchema,
  tierFor,
  updateLoyaltySettingsSchema,
} from './index';

const tiers = [
  { name: 'Silver', fromSpendMinor: 500_000, earnPercent: 125 },
  { name: 'Gold', fromSpendMinor: 2_000_000, earnPercent: 150 },
];

describe('loyalty (6.2)', () => {
  it('earns whole points, faster in a tier, and never on nothing', () => {
    expect(pointsEarned(84_000, 10, 100)).toBe(84);
    expect(pointsEarned(84_900, 10, 100)).toBe(84);
    expect(pointsEarned(84_000, 10, 150)).toBe(126);
    expect(pointsEarned(0, 10, 100)).toBe(0);
    expect(pointsEarned(-100, 10, 100)).toBe(0);
  });

  it('finds the tier reached and the way to the next', () => {
    expect(tierFor(tiers, 499_999)).toBeNull();
    expect(tierFor(tiers, 500_000)?.name).toBe('Silver');
    expect(tierFor(tiers, 9_000_000)?.name).toBe('Gold');
    expect(nextTier(tiers, 600_000)).toEqual({ name: 'Gold', needMinor: 1_400_000 });
    expect(nextTier(tiers, 2_000_000)).toBeNull();
  });

  it('limits points to the balance, the share of the bill and what a coupon leaves', () => {
    const rules = { ...DEFAULT_LOYALTY, enabled: true };
    // Half of ₹800 is ₹400: 1,600 points at 25 paise.
    expect(maxRedeemable(rules, 5_000, 80_000)).toBe(1_600);
    expect(maxRedeemable(rules, 300, 80_000)).toBe(300);
    expect(maxRedeemable(rules, 99, 80_000)).toBe(0);
    expect(maxRedeemable(rules, 5_000, 80_000, 60_000)).toBe(800);
    expect(maxRedeemable({ ...rules, enabled: false }, 5_000, 80_000)).toBe(0);
  });

  it('checks the settings: tiers rise and have their own names', () => {
    const base = { ...DEFAULT_LOYALTY, version: null };
    expect(updateLoyaltySettingsSchema.safeParse({ ...base, tiers }).success).toBe(true);
    expect(
      updateLoyaltySettingsSchema.safeParse({ ...base, tiers: [...tiers].reverse() }).success,
    ).toBe(false);
    const twice = tiers.map((t) => ({ ...t, name: 'Gold' }));
    expect(updateLoyaltySettingsSchema.safeParse({ ...base, tiers: twice }).success).toBe(false);
    expect(updateLoyaltySettingsSchema.safeParse({ ...base, pointsPer100: 0 }).success).toBe(false);
  });

  it('needs a reason and a real change to correct points', () => {
    const requestId = '0198a3d2-0000-7000-8000-000000000001';
    expect(adjustPointsSchema.safeParse({ requestId, points: 0, reason: 'Sorry' }).success).toBe(
      false,
    );
    expect(adjustPointsSchema.safeParse({ requestId, points: 5, reason: ' ' }).success).toBe(false);
    expect(adjustPointsSchema.safeParse({ requestId, points: -5, reason: 'Typo' }).success).toBe(
      true,
    );
  });
});

const coupon = {
  code: 'welcome10',
  description: 'Ten percent off',
  kind: 'percent' as const,
  percentBps: 1_000,
  amountMinor: null,
  maxDiscountMinor: 5_000,
  minSubtotalMinor: 50_000,
  startsAt: null,
  endsAt: Date.UTC(2026, 11, 31, 18, 29),
  totalLimit: null,
  perCustomerLimit: 1,
  branchIds: null,
  showToGuests: true,
};

describe('coupons (6.3)', () => {
  it('reads codes in capitals and refuses anything else', () => {
    expect(couponCodeSchema.parse(' diwali25 ')).toBe('DIWALI25');
    for (const bad of ['ab', 'A B C', 'OFF-10', 'X'.repeat(21)]) {
      expect(couponCodeSchema.safeParse(bad).success, bad).toBe(false);
    }
  });

  it('takes off the percentage up to the cap, or the amount up to the items', () => {
    expect(couponDiscount({ ...coupon, maxDiscountMinor: null }, 80_050)).toBe(8_005);
    expect(couponDiscount(coupon, 80_050)).toBe(5_000);
    const flat = { ...coupon, kind: 'amount' as const, percentBps: null, amountMinor: 10_000 };
    expect(couponDiscount({ ...flat, maxDiscountMinor: null }, 80_000)).toBe(10_000);
    expect(couponDiscount({ ...flat, maxDiscountMinor: null }, 6_000)).toBe(6_000);
  });

  it('says its terms in words', () => {
    expect(couponTerms(coupon)).toBe(
      '10 % off, up to ₹50 · on ₹500 or more · until 31 Dec 2026 · once per customer',
    );
  });

  it('needs the value its kind has, and a last day after the first', () => {
    expect(createCouponSchema.safeParse(coupon).success).toBe(true);
    expect(createCouponSchema.safeParse({ ...coupon, percentBps: null }).success).toBe(false);
    expect(createCouponSchema.safeParse({ ...coupon, kind: 'amount' }).success).toBe(false);
    expect(createCouponSchema.safeParse({ ...coupon, amountMinor: 1_000 }).success).toBe(false);
    expect(createCouponSchema.safeParse({ ...coupon, startsAt: coupon.endsAt }).success).toBe(
      false,
    );
  });
});

describe('customers and feedback (6.1, 6.4)', () => {
  it('sorts customers into groups', () => {
    const now = Date.UTC(2026, 11, 24);
    const at = (days: number) => now - days * 86_400_000;
    const none = { visits: 0, recentVisits: 0, spentMinor: 0, lastVisitAt: null };
    expect(segmentsOf(none, now)).toEqual([]);
    expect(segmentsOf({ ...none, visits: 1, recentVisits: 1, lastVisitAt: at(2) }, now)).toEqual([
      'new',
    ]);
    expect(segmentsOf({ ...none, visits: 1, lastVisitAt: at(61) }, now)).toEqual(['inactive']);
    expect(
      segmentsOf({ visits: 9, recentVisits: 4, spentMinor: 1_000_000, lastVisitAt: at(1) }, now),
    ).toEqual(['regular', 'frequent', 'high_value']);
  });

  it('accepts a phone as typed and an empty name', () => {
    expect(createCustomerSchema.parse({ phone: '98765 43210', name: ' ' })).toEqual({
      phone: '+919876543210',
      name: null,
    });
    expect(createCustomerSchema.safeParse({ phone: '12345', name: null }).success).toBe(false);
    expect(createCustomerSchema.safeParse({ phone: '9876543210', name: '<b>' }).success).toBe(
      false,
    );
  });

  it('keeps old feedback and bill requests working', () => {
    expect(submitFeedbackSchema.parse({ rating: 4, message: null })).toEqual({
      rating: 4,
      food: null,
      service: null,
      ambience: null,
      kind: null,
      message: null,
    });
    // Rating only a part says too little: the overall rating or a few words are needed.
    expect(submitFeedbackSchema.safeParse({ rating: null, food: 5, message: '' }).success).toBe(
      false,
    );
    expect(
      issueBillSchema.parse({
        discount: null,
        serviceChargeRemoved: false,
        expectedLineCount: 1,
        expectedTotalMinor: 100,
      }),
    ).toMatchObject({ customerId: null, couponCode: null, redeemPoints: 0 });
  });
});
