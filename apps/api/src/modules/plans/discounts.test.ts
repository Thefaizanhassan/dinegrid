import { env } from 'cloudflare:workers';
import type { PlanDto, PriceLineDto } from '@dinegrid/shared';
import { and, desc, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { auditLogs, subscriptionPlans } from '../../db/schema';
import { testClient } from '../../../test/helpers/http';
import { signIn, tenantWithMember } from '../../../test/helpers/tenants';
import { createUser } from '../../../test/helpers/users';

const db = createDb(env.DB);
const DAY = 86_400_000;

async function superAdmin() {
  const user = await createUser({ platformRole: 'super_admin' });
  return signIn(user.email, user.password);
}
async function plan(code: 'starter' | 'professional') {
  return (await db.select().from(subscriptionPlans).where(eq(subscriptionPlans.code, code)).get())!;
}
const line = (pricing: PriceLineDto[], period: string) =>
  pricing.find((p) => p.billingPeriod === period)!;

afterEach(async () => {
  await db
    .update(subscriptionPlans)
    .set({ discounts: {}, priceMonthlyMinor: 99_900 })
    .where(eq(subscriptionPlans.code, 'starter'));
  await db
    .update(subscriptionPlans)
    .set({ discounts: {} })
    .where(eq(subscriptionPlans.code, 'professional'));
});

describe('plan discounts (D-253)', () => {
  it('a plan starts without one, and every price is the list price', async () => {
    const { client: owner } = await tenantWithMember({ subscription: { plan: 'starter' } });
    const starter = await plan('starter');
    expect(starter.discounts).toEqual({});
    const { pricing } = (await owner.get('/api/v1/tenant/subscription')).body.data;
    expect(line(pricing, 'monthly')).toMatchObject({
      standardMinor: starter.priceMonthlyMinor,
      actualMinor: starter.priceMonthlyMinor,
      planDiscount: null,
      current: null,
    });
  });

  it('is set per billing period and reaches the price list, the restaurant and its upgrades', async () => {
    const admin = await superAdmin();
    const { client: owner } = await tenantWithMember({ subscription: { plan: 'starter' } });
    const starter = await plan('starter');
    const professional = await plan('professional');
    const starterPath = `/api/v1/platform/plans/${starter.id}`;

    const set = await admin.patch(starterPath, {
      discounts: {
        monthly: { kind: 'percent', value: 2_000 },
        yearly: { kind: 'amount', value: 100_000 },
      },
    });
    expect(set.status).toBe(200);
    await admin.patch(`/api/v1/platform/plans/${professional.id}`, {
      discounts: { quarterly: { kind: 'percent', value: 1_000 } },
    });

    const list = (await testClient().get('/api/v1/plans')).body.data.plans as PlanDto[];
    expect(list.find((p) => p.code === 'starter')).toMatchObject({
      priceMonthlyMinor: starter.priceMonthlyMinor,
      discounts: {
        monthly: { kind: 'percent', value: 2_000 },
        yearly: { kind: 'amount', value: 100_000 },
      },
    });

    const view = (await owner.get('/api/v1/tenant/subscription')).body.data;
    expect(line(view.pricing, 'monthly')).toMatchObject({
      standardMinor: starter.priceMonthlyMinor,
      actualMinor: starter.priceMonthlyMinor * 0.8,
      planDiscount: { kind: 'percent', value: 2_000 },
      current: null,
    });
    expect(line(view.pricing, 'quarterly')).toMatchObject({
      actualMinor: starter.priceQuarterlyMinor,
      planDiscount: null,
    });
    expect(line(view.pricing, 'yearly').actualMinor).toBe(starter.priceYearlyMinor - 100_000);
    const up = view.upgrades.find((u: { plan: PlanDto }) => u.plan.code === 'professional');
    expect(line(up.pricing, 'quarterly').actualMinor).toBe(professional.priceQuarterlyMinor * 0.9);

    // Taking one period's discount off leaves the other.
    await admin.patch(starterPath, { discounts: { monthly: null } });
    expect((await plan('starter')).discounts).toEqual({
      yearly: { kind: 'amount', value: 100_000 },
    });
    // Editing something else keeps it.
    await admin.patch(starterPath, { isPlaceholder: true, name: starter.name });
    expect((await plan('starter')).discounts).toEqual({
      yearly: { kind: 'amount', value: 100_000 },
    });

    const entry = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, starter.id), eq(auditLogs.action, 'plan.updated')))
      .orderBy(desc(auditLogs.id))
      .get();
    expect(entry?.data).toEqual({
      code: 'starter',
      changes: {
        discounts: {
          from: {
            monthly: { kind: 'percent', value: 2_000 },
            yearly: { kind: 'amount', value: 100_000 },
          },
          to: { yearly: { kind: 'amount', value: 100_000 } },
        },
      },
    });
  });

  it("never moves a restaurant's own agreed price, and applies once that price ends", async () => {
    const admin = await superAdmin();
    const { tenant, client: owner } = await tenantWithMember({ subscription: { plan: 'starter' } });
    const starter = await plan('starter');
    const now = Date.now();
    const prices = `/api/v1/platform/tenants/${tenant.id}/subscription/prices`;
    const rule = { planCode: 'starter', billingPeriod: 'monthly', reason: 'Agreed' };
    await admin.post(prices, {
      ...rule,
      kind: 'discount_percent',
      value: 1_000,
      effectiveFrom: now - DAY,
    });
    await admin.post(prices, {
      ...rule,
      kind: 'standard',
      value: null,
      effectiveFrom: now + 10 * DAY,
    });
    await admin.patch(`/api/v1/platform/plans/${starter.id}`, {
      discounts: { monthly: { kind: 'percent', value: 5_000 } },
    });
    const monthly = line(
      (await owner.get('/api/v1/tenant/subscription')).body.data.pricing,
      'monthly',
    );
    // 10% off the list price, not off the offer; the offer applies from the day it ends.
    expect(monthly.actualMinor).toBe(starter.priceMonthlyMinor * 0.9);
    expect(monthly.planDiscount).toBeNull();
    expect(monthly.upcomingMinor).toBe(starter.priceMonthlyMinor * 0.5);

    // The Super Admin sees what this restaurant pays on every plan, to take the payment.
    const forAdmin = (await admin.get(`/api/v1/platform/tenants/${tenant.id}/subscription`)).body
      .data;
    const pricesOf = (code: string) =>
      forAdmin.planPrices.find((p: { planCode: string }) => p.planCode === code).pricing;
    expect(line(pricesOf('starter'), 'monthly').actualMinor).toBe(starter.priceMonthlyMinor * 0.9);
    const professional = await plan('professional');
    expect(line(pricesOf('professional'), 'yearly').actualMinor).toBe(
      professional.priceYearlyMinor,
    );
  });

  it('refuses an impossible discount and everyone but the Super Admin', async () => {
    const admin = await superAdmin();
    const starter = await plan('starter');
    const path = `/api/v1/platform/plans/${starter.id}`;
    for (const discounts of [
      { monthly: { kind: 'percent', value: 10_001 } },
      { monthly: { kind: 'percent', value: 0 } },
      { monthly: { kind: 'amount', value: starter.priceMonthlyMinor + 1 } },
      { weekly: { kind: 'percent', value: 100 } },
    ]) {
      expect((await admin.patch(path, { discounts })).status, JSON.stringify(discounts)).toBe(422);
    }
    // Lowering the price under an amount off is refused too, naming the discount.
    const amount = { monthly: { kind: 'amount', value: 50_000 } };
    expect((await admin.patch(path, { discounts: amount })).status).toBe(200);
    const lower = await admin.patch(path, { priceMonthlyMinor: 40_000 });
    expect(lower.status).toBe(422);
    expect(lower.body?.error.details.fields).toContainEqual(
      expect.objectContaining({ path: 'discounts.monthly.value' }),
    );
    expect((await plan('starter')).priceMonthlyMinor).toBe(starter.priceMonthlyMinor);

    const { client: owner } = await tenantWithMember();
    expect((await owner.patch(path, { discounts: amount })).status).toBe(403);
  });
});
