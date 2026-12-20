import { env } from 'cloudflare:workers';
import type { LimitDto, PriceLineDto } from '@dinegrid/shared';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { auditLogs, subscriptionPlans } from '../../db/schema';
import { testClient, type TestClient } from '../../../test/helpers/http';
import {
  addMember,
  setSubscription,
  signIn,
  tenantWithMember,
} from '../../../test/helpers/tenants';
import { createUser, invitee } from '../../../test/helpers/users';

const db = createDb(env.DB);
const DAY = 86_400_000;
let seq = 0;
const P = '/api/v1/platform/tenants';

async function superAdmin(client: TestClient = testClient()) {
  const user = await createUser({ platformRole: 'super_admin' });
  return signIn(user.email, user.password, client);
}

async function standard(code: 'starter' | 'professional') {
  return (await db.select().from(subscriptionPlans).where(eq(subscriptionPlans.code, code)).get())!;
}

const outlet = () => {
  seq++;
  return {
    name: `Outlet ${seq}`,
    code: `OV-${seq}`,
    addressLine1: 'Road',
    city: 'Bengaluru',
    stateCode: '29',
    postalCode: '560001',
  };
};

const line = (body: { data: { pricing: PriceLineDto[] } }, period: string) =>
  body.data.pricing.find((p) => p.billingPeriod === period)!;
const limit = (body: { data: { limits: LimitDto[] } }, name: string) =>
  body.data.limits.find((l) => l.limit === name)!;

async function audits(tenantId: string, action: string) {
  return db
    .select()
    .from(auditLogs)
    .where(and(eq(auditLogs.tenantId, tenantId), eq(auditLogs.action, action)))
    .all();
}

describe("a restaurant's own price", () => {
  it('shows the standard and actual price, the next change and the history; owners only read', async () => {
    const { tenant, client: owner } = await tenantWithMember({ subscription: { plan: 'starter' } });
    const admin = await superAdmin();
    const starter = await standard('starter');
    const now = Date.now();

    const discount = await admin.post(`${P}/${tenant.id}/subscription/prices`, {
      planCode: 'starter',
      billingPeriod: 'monthly',
      kind: 'discount_percent',
      value: 1_000,
      effectiveFrom: now - DAY,
      reason: 'Launch offer',
    });
    expect(discount.status).toBe(200);
    await admin.post(`${P}/${tenant.id}/subscription/prices`, {
      planCode: 'starter',
      billingPeriod: 'monthly',
      kind: 'custom',
      value: 49_900,
      effectiveFrom: now + 30 * DAY,
      reason: 'Agreed price from next month',
    });

    const view = await owner.get('/api/v1/tenant/subscription');
    expect(view.status).toBe(200);
    const monthly = line(view.body, 'monthly');
    expect(monthly.standardMinor).toBe(starter.priceMonthlyMinor);
    expect(monthly.actualMinor).toBe(
      starter.priceMonthlyMinor - Math.round(starter.priceMonthlyMinor / 10),
    );
    expect(monthly.current).toMatchObject({ kind: 'discount_percent', reason: 'Launch offer' });
    expect(monthly.upcoming).toMatchObject({ kind: 'custom', value: 49_900 });
    expect(monthly.upcomingMinor).toBe(49_900);
    // Other periods are untouched.
    expect(line(view.body, 'yearly').actualMinor).toBe(starter.priceYearlyMinor);
    expect(view.body.data.priceHistory).toHaveLength(2);
    expect(view.body.data.subscription.plan.priceMonthlyMinor).toBe(starter.priceMonthlyMinor);

    // Back to the standard price from today.
    await admin.post(`${P}/${tenant.id}/subscription/prices`, {
      planCode: 'starter',
      billingPeriod: 'monthly',
      kind: 'standard',
      value: null,
      effectiveFrom: now,
      reason: 'Offer ended',
    });
    const after = await owner.get('/api/v1/tenant/subscription');
    expect(line(after.body, 'monthly')).toMatchObject({
      actualMinor: starter.priceMonthlyMinor,
      current: null,
    });
    expect(await audits(tenant.id, 'subscription.price_set')).toHaveLength(3);

    // Validation, and nobody but the Super Admin may set it.
    const bad = await admin.post(`${P}/${tenant.id}/subscription/prices`, {
      planCode: 'starter',
      billingPeriod: 'monthly',
      kind: 'discount_percent',
      value: 20_000,
      effectiveFrom: now,
      reason: 'Too much',
    });
    expect(bad.status).toBe(422);
    expect(bad.body?.error.details.fields).toContainEqual(
      expect.objectContaining({ path: 'value' }),
    );
    const byOwner = await owner.post(`${P}/${tenant.id}/subscription/prices`, {
      planCode: 'starter',
      billingPeriod: 'monthly',
      kind: 'custom',
      value: 0,
      effectiveFrom: now,
      reason: 'Free please',
    });
    expect(byOwner.status).toBe(403);
    const missing = await admin.post(
      `${P}/00000000-0000-7000-8000-000000000000/subscription/prices`,
      {
        planCode: 'starter',
        billingPeriod: 'monthly',
        kind: 'custom',
        value: 0,
        effectiveFrom: now,
        reason: 'x',
      },
    );
    expect(missing.status).toBe(404);
  });

  it('applies to its own plan only', async () => {
    const { tenant, client: owner } = await tenantWithMember({ subscription: { plan: 'starter' } });
    const admin = await superAdmin();
    await admin.post(`${P}/${tenant.id}/subscription/prices`, {
      planCode: 'starter',
      billingPeriod: 'yearly',
      kind: 'custom',
      value: 1_000,
      effectiveFrom: Date.now() - DAY,
      reason: 'Partner',
    });
    await setSubscription(tenant.id, { plan: 'professional' });
    const view = await owner.get('/api/v1/tenant/subscription');
    const pro = await standard('professional');
    expect(line(view.body, 'yearly').actualMinor).toBe(pro.priceYearlyMinor);
  });
});

describe("a restaurant's own limits", () => {
  it('raise, lift and restore the outlet limit, enforced by the server with counts', async () => {
    const { tenant, client: owner } = await tenantWithMember({ subscription: { plan: 'starter' } });
    const admin = await superAdmin();
    expect((await owner.post('/api/v1/tenant/branches', outlet())).status).toBe(201);
    expect((await owner.post('/api/v1/tenant/branches', outlet())).status).toBe(403);

    const set = await admin.put(`${P}/${tenant.id}/subscription/limits`, {
      limit: 'maxBranches',
      mode: 'custom',
      value: 3,
      reason: 'Chain of three',
    });
    expect(set.status).toBe(200);
    expect(limit(set.body, 'maxBranches')).toMatchObject({
      planValue: 1,
      value: 3,
      overridden: true,
      used: 1,
      remaining: 2,
    });
    expect((await owner.post('/api/v1/tenant/branches', outlet())).status).toBe(201);
    expect((await owner.post('/api/v1/tenant/branches', outlet())).status).toBe(201);
    const full = await owner.post('/api/v1/tenant/branches', outlet());
    expect(full.status).toBe(403);
    expect(full.body?.error.details).toMatchObject({ limit: 'maxBranches', max: 3, used: 3 });

    await admin.put(`${P}/${tenant.id}/subscription/limits`, {
      limit: 'maxBranches',
      mode: 'unlimited',
      value: null,
      reason: 'Enterprise deal',
    });
    expect((await owner.post('/api/v1/tenant/branches', outlet())).status).toBe(201);
    const view = await owner.get('/api/v1/tenant/subscription');
    expect(limit(view.body, 'maxBranches')).toMatchObject({
      value: null,
      remaining: null,
      used: 4,
    });

    // Back to the plan: nothing is removed, new outlets are refused.
    const back = await admin.put(`${P}/${tenant.id}/subscription/limits`, {
      limit: 'maxBranches',
      mode: 'plan',
      value: null,
      reason: 'Deal ended',
    });
    expect(limit(back.body, 'maxBranches')).toMatchObject({
      value: 1,
      overridden: false,
      used: 4,
      remaining: 0,
    });
    expect((await owner.post('/api/v1/tenant/branches', outlet())).status).toBe(403);
    expect(await audits(tenant.id, 'subscription.limit_set')).toHaveLength(3);

    const bad = await admin.put(`${P}/${tenant.id}/subscription/limits`, {
      limit: 'maxStaff',
      mode: 'custom',
      value: null,
      reason: 'x',
    });
    expect(bad.status).toBe(422);
    expect(
      (
        await owner.put(`${P}/${tenant.id}/subscription/limits`, {
          limit: 'maxStaff',
          mode: 'unlimited',
          value: null,
          reason: 'x',
        })
      ).status,
    ).toBe(403);
  });

  it('a staff seat limit of its own counts invitations', async () => {
    const { tenant, client: owner } = await tenantWithMember({ subscription: { plan: 'starter' } });
    const admin = await superAdmin();
    await admin.put(`${P}/${tenant.id}/subscription/limits`, {
      limit: 'maxStaff',
      mode: 'custom',
      value: 2,
      reason: 'Small team',
    });
    const invite = (n: number) =>
      owner.post('/api/v1/tenant/members/invitations', {
        ...invitee(),
        email: `seat-${n}-${Date.now()}@example.com`,
        role: 'waiter',
        allBranches: true,
      });
    expect((await invite(1)).status).toBe(201);
    const third = await invite(2);
    expect(third.status).toBe(403);
    expect(third.body?.error.details).toMatchObject({ limit: 'maxStaff', max: 2, used: 2 });
  });
});

describe('moving up a plan', () => {
  it('during the trial applies at once; only to a higher plan; owners only', async () => {
    const { tenant, client: owner } = await tenantWithMember({
      subscription: {
        plan: 'starter',
        status: 'trialing',
        billingPeriod: null,
        currentPeriodEnd: null,
        trialEndsAt: Date.now() + 10 * DAY,
      },
    });
    const manager = await createUser();
    await addMember(tenant.id, manager.id, { role: 'restaurant_manager' });
    const mgr = await signIn(manager.email, manager.password);
    const ask = { planCode: 'professional', billingPeriod: 'monthly', note: null };
    expect((await mgr.post('/api/v1/tenant/subscription/upgrade', ask)).status).toBe(403);
    expect(
      (await owner.post('/api/v1/tenant/subscription/upgrade', { ...ask, planCode: 'starter' }))
        .status,
    ).toBe(422);

    const res = await owner.post('/api/v1/tenant/subscription/upgrade', ask);
    expect(res.status).toBe(200);
    expect(res.body?.data).toMatchObject({ applied: true, status: 'trialing' });
    expect(res.body?.data.subscription.plan.code).toBe('professional');
    expect(res.body?.data.requests[0]).toMatchObject({
      status: 'completed',
      planCode: 'professional',
    });
    expect(res.body?.data.upgrades.map((u: { plan: { code: string } }) => u.plan.code)).toEqual([
      'enterprise',
    ]);
    expect(await audits(tenant.id, 'subscription.upgraded')).toHaveLength(1);
    // Down is not offered.
    expect(
      (await owner.post('/api/v1/tenant/subscription/upgrade', { ...ask, planCode: 'starter' }))
        .status,
    ).toBe(422);
  });

  it('a paying restaurant asks; the Super Admin completes or turns it down', async () => {
    const { tenant, client: owner } = await tenantWithMember({
      subscription: { plan: 'starter', billingPeriod: 'monthly' },
    });
    const other = await tenantWithMember({ subscription: { plan: 'starter' } });
    const admin = await superAdmin();
    const ask = { planCode: 'enterprise', billingPeriod: 'yearly', note: 'Opening two more' };

    const first = await owner.post('/api/v1/tenant/subscription/upgrade', ask);
    expect(first.status).toBe(200);
    expect(first.body?.data.applied).toBe(false);
    expect(first.body?.data.subscription.plan.code).toBe('starter');
    const pending = first.body?.data.requests[0];
    expect(pending).toMatchObject({ status: 'pending', planCode: 'enterprise' });
    expect((await owner.post('/api/v1/tenant/subscription/upgrade', ask)).status).toBe(409);

    // Withdrawn, then asked again.
    const cancel = await owner.post(`/api/v1/tenant/subscription/upgrade/${pending.id}/cancel`);
    expect(cancel.status).toBe(200);
    expect(
      (await owner.post(`/api/v1/tenant/subscription/upgrade/${pending.id}/cancel`)).status,
    ).toBe(409);
    const again = await owner.post('/api/v1/tenant/subscription/upgrade', ask);
    const id = again.body?.data.requests[0].id as string;

    const list = await admin.get('/api/v1/platform/plan-requests');
    expect(list.body?.data.requests).toContainEqual(
      expect.objectContaining({ id, tenantId: tenant.id, planCode: 'enterprise' }),
    );
    expect((await owner.get('/api/v1/platform/plan-requests')).status).toBe(403);
    // Another restaurant's id does not reach it; another restaurant cannot cancel it.
    expect(
      (
        await admin.post(`${P}/${other.tenant.id}/subscription/requests/${id}/decision`, {
          action: 'complete',
          note: null,
        })
      ).status,
    ).toBe(404);
    expect(
      (await other.client.post(`/api/v1/tenant/subscription/upgrade/${id}/cancel`)).status,
    ).toBe(404);

    const done = await admin.post(`${P}/${tenant.id}/subscription/requests/${id}/decision`, {
      action: 'complete',
      note: 'Paid by bank transfer',
    });
    expect(done.status).toBe(200);
    expect(done.body?.data.subscription).toMatchObject({
      billingPeriod: 'yearly',
      plan: { code: 'enterprise' },
    });
    expect(
      (
        await admin.post(`${P}/${tenant.id}/subscription/requests/${id}/decision`, {
          action: 'decline',
          note: 'late',
        })
      ).status,
    ).toBe(409);
    expect(await audits(tenant.id, 'subscription.upgrade_decided')).toHaveLength(1);

    // Turning down needs a reason.
    const ask2 = await other.client.post('/api/v1/tenant/subscription/upgrade', {
      ...ask,
      planCode: 'professional',
    });
    const id2 = ask2.body?.data.requests[0].id as string;
    const noReason = await admin.post(
      `${P}/${other.tenant.id}/subscription/requests/${id2}/decision`,
      { action: 'decline', note: null },
    );
    expect(noReason.status).toBe(422);
    const declined = await admin.post(
      `${P}/${other.tenant.id}/subscription/requests/${id2}/decision`,
      { action: 'decline', note: 'Payment not received' },
    );
    expect(declined.body?.data.requests[0]).toMatchObject({
      status: 'declined',
      decisionNote: 'Payment not received',
    });
    expect(declined.body?.data.subscription.plan.code).toBe('starter');
  });
});
