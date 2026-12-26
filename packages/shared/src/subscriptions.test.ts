import { describe, expect, it } from 'vitest';
import {
  dayStartIst,
  discountedMinor,
  effectiveSubscriptionStatus,
  GRACE_DAYS,
  graceEndsAt,
  isSubscriptionUsable,
  PLAN_FEATURES,
  planPriceFor,
  setSubscriptionSchema,
  updatePlanSchema,
} from './subscriptions';
import { registerRestaurantSchema } from './registration';

const DAY = 86_400_000;
const END = Date.UTC(2026, 6, 1);

describe('effectiveSubscriptionStatus', () => {
  const trial = { status: 'trialing' as const, trialEndsAt: END, currentPeriodEnd: null };
  const paid = { status: 'active' as const, trialEndsAt: null, currentPeriodEnd: END };

  it('follows the end date, then grace, then expiry (boundaries exact)', () => {
    expect(effectiveSubscriptionStatus(trial, END - 1)).toBe('trialing');
    expect(effectiveSubscriptionStatus(trial, END)).toBe('grace');
    expect(effectiveSubscriptionStatus(paid, END - 1)).toBe('active');
    expect(effectiveSubscriptionStatus(paid, END + GRACE_DAYS * DAY - 1)).toBe('grace');
    expect(effectiveSubscriptionStatus(paid, END + GRACE_DAYS * DAY)).toBe('expired');
    expect(graceEndsAt(paid)).toBe(END + GRACE_DAYS * DAY);
  });

  it('is suspended whenever the restaurant is, and none without a subscription', () => {
    expect(effectiveSubscriptionStatus(paid, END - 1, 'suspended')).toBe('suspended');
    expect(effectiveSubscriptionStatus(null, END)).toBe('none');
    expect(effectiveSubscriptionStatus({ ...paid, currentPeriodEnd: null }, 0)).toBe('expired');
  });

  it('only trialing, active and grace are usable', () => {
    expect(
      ['trialing', 'active', 'grace', 'expired', 'suspended', 'none'].map((s) =>
        isSubscriptionUsable(s as never),
      ),
    ).toEqual([true, true, true, false, false, false]);
  });
});

describe('plan and subscription schemas', () => {
  it('accepts partial plan edits with integer paise and positive limits', () => {
    expect(updatePlanSchema.parse({ priceMonthlyMinor: 0, limits: { maxBranches: null } })).toEqual(
      {
        priceMonthlyMinor: 0,
        limits: { maxBranches: null },
      },
    );
    for (const bad of [
      {},
      { priceMonthlyMinor: 10.5 },
      { priceYearlyMinor: -1 },
      { limits: { maxStaff: 0 } },
      { limits: { maxSeats: 3 } },
      { features: ['qr_ordering', 'qr_ordering'] },
      { features: ['x'] },
      { code: 'gold' },
    ]) {
      expect(updatePlanSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    expect(updatePlanSchema.safeParse({ features: [...PLAN_FEATURES] }).success).toBe(true);
  });

  it('requires the right fields for each subscription status', () => {
    expect(
      setSubscriptionSchema.safeParse({ status: 'trialing', planCode: 'starter', trialEndsAt: END })
        .success,
    ).toBe(true);
    expect(
      setSubscriptionSchema.safeParse({
        status: 'active',
        planCode: 'starter',
        billingPeriod: 'monthly',
        currentPeriodEnd: END,
      }).success,
    ).toBe(true);
    for (const bad of [
      { status: 'active', planCode: 'starter', currentPeriodEnd: END },
      { status: 'trialing', planCode: 'starter' },
      { status: 'trialing', planCode: 'starter', trialEndsAt: END, billingPeriod: 'monthly' },
      { status: 'paid', planCode: 'starter' },
    ]) {
      expect(setSubscriptionSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('sign-up accepts only known plan codes', () => {
    const base = {
      restaurantName: 'A',
      slug: 'abc-cafe',
      ownerName: 'A',
      email: 'a@b.co',
      password: 'x'.repeat(10),
      phone: '+919876543210',
    };
    expect(registerRestaurantSchema.safeParse({ ...base, planCode: 'professional' }).success).toBe(
      true,
    );
    expect(registerRestaurantSchema.safeParse({ ...base, planCode: 'gold' }).success).toBe(false);
  });
});

describe('dayStartIst', () => {
  // Midnight in India is 18:30 UTC the day before.
  const midnight = Date.UTC(2026, 11, 9, 18, 30);
  it('gives the start of the calendar day in India', () => {
    expect(dayStartIst(midnight)).toBe(midnight);
    expect(dayStartIst(midnight + 1)).toBe(midnight);
    expect(dayStartIst(midnight + DAY - 1)).toBe(midnight);
    expect(dayStartIst(midnight - 1)).toBe(midnight - DAY);
    // 03:00 UTC on 10 December is 08:30 that morning in India.
    expect(dayStartIst(Date.UTC(2026, 11, 10, 3))).toBe(midnight);
  });
});

describe('plan discounts (D-253)', () => {
  const plan = {
    priceMonthlyMinor: 249_900,
    priceQuarterlyMinor: 674_700,
    priceYearlyMinor: 2_499_000,
    discounts: {},
  };

  it('leaves every price as it is when there is no discount', () => {
    for (const [period, minor] of [
      ['monthly', 249_900],
      ['quarterly', 674_700],
      ['yearly', 2_499_000],
    ] as const) {
      expect(planPriceFor(plan, period)).toEqual({
        listMinor: minor,
        payableMinor: minor,
        discount: null,
      });
    }
  });

  it('takes a percentage or an amount off the period it is set for only', () => {
    const offer = {
      ...plan,
      discounts: {
        monthly: { kind: 'percent', value: 1_250 },
        yearly: { kind: 'amount', value: 499_000 },
      } as const,
    };
    // 12.5% of 2,499.00 is 312.375: rounded to the paisa.
    expect(planPriceFor(offer, 'monthly').payableMinor).toBe(249_900 - 31_238);
    expect(planPriceFor(offer, 'quarterly').payableMinor).toBe(674_700);
    expect(planPriceFor(offer, 'yearly').payableMinor).toBe(2_000_000);
    expect(discountedMinor(10_000, { kind: 'percent', value: 10_000 })).toBe(0);
    expect(discountedMinor(10_000, { kind: 'amount', value: 20_000 })).toBe(0);
  });

  it('checks a discount: a known period and kind, above zero, at most 100%', () => {
    const ok = (discounts: unknown) => updatePlanSchema.safeParse({ discounts }).success;
    expect(ok({ monthly: { kind: 'percent', value: 2_000 }, yearly: null })).toBe(true);
    expect(ok({ monthly: { kind: 'percent', value: 10_001 } })).toBe(false);
    expect(ok({ monthly: { kind: 'percent', value: 0 } })).toBe(false);
    expect(ok({ monthly: { kind: 'amount', value: 1.5 } })).toBe(false);
    expect(ok({ monthly: { kind: 'custom', value: 5 } })).toBe(false);
    expect(ok({ weekly: { kind: 'percent', value: 5 } })).toBe(false);
  });
});
