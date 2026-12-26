import { PLAN_FEATURES, RELEASED_PLAN_FEATURES, type PlanDto } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import { formatInrShort } from './format';
import {
  bestSaving,
  chosenPlan,
  discountText,
  featureLines,
  limitLines,
  monthlyEquivalent,
  parsePeriod,
  parsePlanCode,
  periodOffer,
  planPrice,
  registerHref,
  savingPercent,
} from './plans';

function plan(over: Partial<PlanDto> = {}): PlanDto {
  return {
    id: 'p1',
    code: 'professional',
    name: 'Professional',
    description: 'For growing restaurants.',
    currency: 'INR',
    priceMonthlyMinor: 249_900,
    priceQuarterlyMinor: 674_700,
    priceYearlyMinor: 2_499_000,
    discounts: {},
    limits: {
      maxBranches: 3,
      maxStaff: 40,
      maxTables: 60,
      maxMonthlyOrders: 15_000,
      maxStorageMb: 5120,
    },
    features: ['qr_ordering', 'waiter_app', 'online_payments', 'whatsapp_notifications'],
    isPublic: true,
    isPlaceholder: false,
    ...over,
  };
}

describe('plan prices', () => {
  it('reads the price of each billing period from the plan', () => {
    const p = plan();
    expect(planPrice(p, 'monthly')).toBe(249_900);
    expect(planPrice(p, 'quarterly')).toBe(674_700);
    expect(planPrice(p, 'yearly')).toBe(2_499_000);
    expect(monthlyEquivalent(p, 'monthly')).toBe(249_900);
    expect(monthlyEquivalent(p, 'quarterly')).toBe(224_900);
    expect(monthlyEquivalent(p, 'yearly')).toBe(208_250);
  });

  it('works out the saving against monthly, rounded down, never negative', () => {
    const p = plan();
    expect(savingPercent(p, 'monthly')).toBe(0);
    expect(savingPercent(p, 'quarterly')).toBe(10); // 7,497 → 6,747
    expect(savingPercent(p, 'yearly')).toBe(16); // 29,988 → 24,990 is 16.66 %
    expect(savingPercent(plan({ priceYearlyMinor: 3_000_000 }), 'yearly')).toBe(0);
    expect(savingPercent(plan({ priceMonthlyMinor: 0, priceYearlyMinor: 0 }), 'yearly')).toBe(0);
    expect(bestSaving([plan(), plan({ priceYearlyMinor: 1_499_400 })], 'yearly')).toBe(50);
    expect(bestSaving([], 'yearly')).toBe(0);
  });

  it('uses the discounted price everywhere a discount is set, and only there (D-253)', () => {
    const p = plan({ discounts: { yearly: { kind: 'percent', value: 2_000 } } });
    expect(planPrice(p, 'monthly')).toBe(249_900);
    expect(planPrice(p, 'yearly')).toBe(1_999_200);
    expect(monthlyEquivalent(p, 'yearly')).toBe(166_600);
    expect(savingPercent(p, 'yearly')).toBe(33); // against 29,988 a year paid monthly
    expect(periodOffer([p], 'monthly')).toBeNull();
    expect(periodOffer([p], 'yearly')).toBe('up to 33% off');
    // A discount on monthly billing is an offer too, and longer periods then save less.
    const cheap = plan({ discounts: { monthly: { kind: 'amount', value: 124_950 } } });
    expect(periodOffer([cheap], 'monthly')).toBe('up to 50% off');
    expect(savingPercent(cheap, 'yearly')).toBe(0);
    expect(discountText({ kind: 'percent', value: 1_250 })).toBe('12.5% off');
    expect(discountText({ kind: 'amount', value: 50_000 })).toBe('₹500 off');
  });

  it('shows whole rupees without paise in price lists', () => {
    expect(formatInrShort(249_900)).toBe('₹2,499');
    expect(formatInrShort(208_250)).toBe('₹2,082.50');
    expect(formatInrShort(0)).toBe('₹0');
  });
});

describe('plan limits and features', () => {
  it('lists every limit, singular, plural and unlimited', () => {
    expect(limitLines(plan())).toEqual([
      '3 outlets',
      '40 staff members',
      '60 tables',
      '15,000 orders a month',
      '5 GB photo storage',
    ]);
    const tiny = plan({
      limits: {
        maxBranches: 1,
        maxStaff: 1,
        maxTables: 1,
        maxMonthlyOrders: 1,
        maxStorageMb: 500,
      },
    });
    expect(limitLines(tiny)).toEqual([
      '1 outlet',
      '1 staff member',
      '1 table',
      '1 order a month',
      '500 MB photo storage',
    ]);
    const big = plan({
      limits: {
        maxBranches: null,
        maxStaff: null,
        maxTables: null,
        maxMonthlyOrders: null,
        maxStorageMb: null,
      },
    });
    expect(limitLines(big)).toEqual([
      'Unlimited outlets',
      'Unlimited staff',
      'Unlimited tables',
      'Unlimited orders',
      'Unlimited photo storage',
    ]);
  });

  it('lists every feature with whether the plan has it and whether it exists yet', () => {
    const lines = featureLines(plan());
    expect(lines.map((l) => l.feature)).toEqual([...PLAN_FEATURES]);
    expect(lines.find((l) => l.feature === 'qr_ordering')).toMatchObject({
      included: true,
      released: true,
      label: 'QR table ordering',
    });
    // Included in the plan but not built yet: shown as coming later, never as working.
    expect(lines.find((l) => l.feature === 'whatsapp_notifications')).toMatchObject({
      included: true,
      released: false,
    });
    expect(lines.find((l) => l.feature === 'inventory')).toMatchObject({ included: false });
    for (const f of RELEASED_PLAN_FEATURES) {
      expect(lines.find((l) => l.feature === f)?.released).toBe(true);
    }
  });
});

describe('choosing a plan to sign up with', () => {
  const offered = [
    plan({ code: 'starter', name: 'Starter' }),
    plan(),
    plan({ code: 'enterprise', name: 'Enterprise' }),
  ];

  it('reads only known plan codes and billing periods from the address', () => {
    expect(parsePlanCode('enterprise')).toBe('enterprise');
    expect(parsePlanCode('Enterprise')).toBeNull();
    expect(parsePlanCode('gold')).toBeNull();
    expect(parsePlanCode(null)).toBeNull();
    expect(parsePeriod('yearly')).toBe('yearly');
    expect(parsePeriod('weekly')).toBe('monthly');
    expect(parsePeriod(null)).toBe('monthly');
  });

  it('keeps the plan asked for when it is offered, else the default, else the first', () => {
    expect(chosenPlan(offered, 'enterprise')).toBe('enterprise');
    expect(chosenPlan(offered, null)).toBe('starter');
    // A plan the Super Admin has taken off the price list is not offered.
    const noStarter = offered.filter((p) => p.code !== 'starter');
    expect(chosenPlan(noStarter, 'starter')).toBe('professional');
    expect(chosenPlan(noStarter, null)).toBe('professional');
    expect(chosenPlan([], 'starter')).toBeNull();
  });

  it('links the price list to the sign-up form with the plan and period', () => {
    expect(registerHref('professional', 'monthly')).toBe('/register?plan=professional');
    expect(registerHref('enterprise', 'yearly')).toBe('/register?plan=enterprise&period=yearly');
  });
});
