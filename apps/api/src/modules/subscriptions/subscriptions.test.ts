import { env } from 'cloudflare:workers';
import { GRACE_DAYS, TRIAL_DAYS } from '@dinegrid/shared';
import { and, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { createDb } from '../../db/client';
import { constraintViolation } from '../../db/errors';
import { auditLogs, branches, subscriptionPlans, subscriptions, tenants } from '../../db/schema';
import { newId } from '../../lib/id';
import { DAY_MS } from '../../lib/time';
import { manualClock } from '../../../test/helpers/clock';
import { testClient, type TestClient } from '../../../test/helpers/http';
import {
  addMember,
  createTenant,
  setSubscription,
  signIn,
  tenantWithMember,
} from '../../../test/helpers/tenants';
import { createUser, invitee, markEmailVerified } from '../../../test/helpers/users';

const db = createDb(env.DB);
const PASSWORD = 'a long enough password';
let seq = 0;

const outlet = () => {
  seq++;
  return {
    name: `Outlet ${seq}`,
    code: `O-${seq}`,
    addressLine1: 'Road',
    city: 'Bengaluru',
    stateCode: '29',
    postalCode: '560001',
  };
};
const email = () => `seat-${++seq}-${Date.now()}@example.com`;

async function plan(code: 'starter' | 'professional' | 'enterprise') {
  return (await db.select().from(subscriptionPlans).where(eq(subscriptionPlans.code, code)).get())!;
}

async function setPlanLimits(
  code: 'starter' | 'professional' | 'enterprise',
  values: Partial<{ maxBranches: number | null; maxStaff: number | null; isPublic: boolean }>,
) {
  await db.update(subscriptionPlans).set(values).where(eq(subscriptionPlans.code, code));
}

async function superAdmin(client: TestClient = testClient()) {
  const user = await createUser({ platformRole: 'super_admin' });
  return signIn(user.email, user.password, client);
}

async function signup(client: TestClient, extra: Record<string, unknown> = {}) {
  seq++;
  const email = `plan-owner-${seq}-${Date.now()}@example.com`;
  const res = await client.post('/api/v1/registration', {
    restaurantName: 'Plan Cafe',
    slug: `plan-cafe-${seq}-${Date.now() % 100000}`,
    ownerName: 'Asha',
    email,
    password: PASSWORD,
    phone: '+919876543210',
    ...extra,
  });
  await markEmailVerified(email);
  return res;
}

describe('plans', () => {
  it('are seeded as three placeholder plans and listed publicly', async () => {
    const res = await testClient().get('/api/v1/plans');
    expect(res.status).toBe(200);
    expect(res.res.headers.get('cache-control')).toContain('public');
    const plans = res.body?.data.plans as {
      code: string;
      isPlaceholder: boolean;
      currency: string;
    }[];
    expect(plans.map((p) => p.code)).toEqual(['starter', 'professional', 'enterprise']);
    for (const p of plans) expect(p).toMatchObject({ isPlaceholder: true, currency: 'INR' });
    expect(res.body?.data.plans[0].limits).toMatchObject({ maxBranches: 1, maxStaff: 10 });
    expect(res.body?.data.plans[2].limits).toMatchObject({ maxBranches: null, maxStaff: null });
    for (const p of res.body?.data.plans ?? []) {
      expect(Number.isInteger(p.priceMonthlyMinor)).toBe(true);
    }
  });

  it('the database refuses invalid plan values', async () => {
    const starter = await plan('starter');
    const bad = [
      { priceMonthlyMinor: -1 },
      { maxBranches: 0 },
      { features: 'qr_ordering' as unknown as [] },
      { currency: 'USD' },
      { code: 'gold' as 'starter' },
    ];
    for (const values of bad) {
      const error = await db
        .update(subscriptionPlans)
        .set(values)
        .where(eq(subscriptionPlans.id, starter.id))
        .then(
          () => null,
          (e: unknown) => e,
        );
      expect(constraintViolation(error)?.kind, JSON.stringify(values)).toBe('check');
    }
  });
});

describe('sign-up starts a trial', () => {
  it('on Starter by default, or on the chosen public plan, with an audit entry', async () => {
    const client = testClient();
    const res = await signup(client);
    expect(res.status).toBe(201);
    const tenantId = res.body?.data.tenant.id as string;
    const sub = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.tenantId, tenantId))
      .get();
    expect(sub).toMatchObject({
      planId: (await plan('starter')).id,
      status: 'trialing',
      billingPeriod: null,
    });
    expect(sub!.trialEndsAt! - sub!.createdAt).toBe(TRIAL_DAYS * DAY_MS);
    const entry = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, tenantId), eq(auditLogs.action, 'subscription.started')))
      .get();
    expect(entry?.data).toMatchObject({ plan: 'starter', status: 'trialing' });

    const view = await client.get('/api/v1/tenant/subscription');
    expect(view.status).toBe(200);
    expect(view.body?.data).toMatchObject({
      status: 'trialing',
      usage: { branches: 0, staff: 1 },
      subscription: { plan: { code: 'starter' }, usable: true, storedStatus: 'trialing' },
    });

    const pro = await signup(testClient(), { planCode: 'professional' });
    const proSub = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.tenantId, pro.body?.data.tenant.id))
      .get();
    expect(proSub?.planId).toBe((await plan('professional')).id);
  });

  it('refuses a hidden or unknown plan and writes nothing', async () => {
    await setPlanLimits('enterprise', { isPublic: false });
    try {
      const res = await signup(testClient(), { planCode: 'enterprise', slug: 'hidden-plan-cafe' });
      expect(res.status).toBe(422);
      expect(res.body?.error.details.fields[0].path).toBe('planCode');
      expect(
        await db.select().from(tenants).where(eq(tenants.slug, 'hidden-plan-cafe')).get(),
      ).toBeUndefined();
      expect((await signup(testClient(), { planCode: 'gold' })).status).toBe(422);
      const listed = await testClient().get('/api/v1/plans');
      expect(listed.body?.data.plans.map((p: { code: string }) => p.code)).not.toContain(
        'enterprise',
      );
    } finally {
      await setPlanLimits('enterprise', { isPublic: true });
    }
  });
});

describe('subscription status over time', () => {
  it('trialing → grace (still usable) → expired (changes blocked, reads allowed) → renewed', async () => {
    const start = Date.UTC(2026, 6, 1);
    const clock = manualClock(start);
    const tenant = await createTenant(
      {},
      {
        plan: 'professional',
        status: 'trialing',
        billingPeriod: null,
        trialEndsAt: start + TRIAL_DAYS * DAY_MS,
        currentPeriodEnd: null,
      },
    );
    const owner = await createUser();
    await addMember(tenant.id, owner.id);
    const at = (ms: number) => {
      clock.set(ms);
      return signIn(owner.email, owner.password, testClient({ clock }));
    };

    let client = await at(start);
    expect((await client.post('/api/v1/tenant/branches', outlet())).status).toBe(201);

    client = await at(start + TRIAL_DAYS * DAY_MS + DAY_MS);
    const grace = await client.get('/api/v1/tenant/subscription');
    expect(grace.body?.data.status).toBe('grace');
    expect(grace.body?.data.subscription.graceEndsAt).toBe(
      start + (TRIAL_DAYS + GRACE_DAYS) * DAY_MS,
    );
    expect((await client.post('/api/v1/tenant/branches', outlet())).status).toBe(201);

    client = await at(start + (TRIAL_DAYS + GRACE_DAYS) * DAY_MS);
    const expired = await client.get('/api/v1/tenant/subscription');
    expect(expired.body?.data).toMatchObject({
      status: 'expired',
      subscription: { usable: false },
    });
    const blocked = await client.post('/api/v1/tenant/branches', outlet());
    expect(blocked.status).toBe(402);
    expect(blocked.body?.error).toMatchObject({
      code: 'SUBSCRIPTION_INACTIVE',
      details: { status: 'expired' },
    });
    const list = await client.get('/api/v1/tenant/branches');
    expect(list.status).toBe(200);
    const id = list.body?.data.branches[0].id as string;
    expect((await client.patch(`/api/v1/tenant/branches/${id}`, { name: 'X' })).status).toBe(402);
    expect((await client.post(`/api/v1/tenant/branches/${id}/archive`)).status).toBe(200);
    expect((await client.post(`/api/v1/tenant/branches/${id}/restore`)).status).toBe(402);
    expect(
      (
        await client.post('/api/v1/tenant/members/invitations', {
          ...invitee(),
          email: email(),
          role: 'waiter',
          allBranches: true,
        })
      ).status,
    ).toBe(402);

    const admin = await superAdmin(testClient({ clock }));
    const renew = await admin.put(`/api/v1/platform/tenants/${tenant.id}/subscription`, {
      status: 'active',
      planCode: 'professional',
      billingPeriod: 'monthly',
      currentPeriodEnd: clock.now() + 30 * DAY_MS,
      note: 'Paid by bank transfer',
    });
    expect(renew.status).toBe(200);
    expect(renew.body?.data).toMatchObject({
      status: 'active',
      subscription: { billingPeriod: 'monthly' },
    });
    expect((await client.post('/api/v1/tenant/branches', outlet())).status).toBe(201);
  });

  it('a restaurant without a subscription cannot make changes', async () => {
    const { client } = await tenantWithMember({ subscription: null });
    const res = await client.post('/api/v1/tenant/branches', outlet());
    expect(res.status).toBe(402);
    expect(res.body?.error.details.status).toBe('none');
    const view = await client.get('/api/v1/tenant/subscription');
    expect(view.body?.data).toMatchObject({ status: 'none', subscription: null });
  });

  it('only owners and restaurant managers see the subscription; suspended shows as suspended', async () => {
    const { tenant, client } = await tenantWithMember();
    const waiter = await createUser();
    await addMember(tenant.id, waiter.id, { role: 'waiter' });
    expect(
      (await (await signIn(waiter.email, waiter.password)).get('/api/v1/tenant/subscription'))
        .status,
    ).toBe(403);
    const manager = await createUser();
    await addMember(tenant.id, manager.id, { role: 'restaurant_manager' });
    expect(
      (await (await signIn(manager.email, manager.password)).get('/api/v1/tenant/subscription'))
        .status,
    ).toBe(200);

    await db.update(tenants).set({ status: 'suspended' }).where(eq(tenants.id, tenant.id));
    const view = await client.get('/api/v1/tenant/subscription');
    expect(view.status).toBe(200);
    expect(view.body?.data.status).toBe('suspended');
  });
});

describe('outlet limit', () => {
  it('Starter allows one outlet; archiving frees the slot; restoring needs one', async () => {
    const { client } = await tenantWithMember({ subscription: { plan: 'starter' } });
    const first = await client.post('/api/v1/tenant/branches', outlet());
    expect(first.status).toBe(201);
    const second = await client.post('/api/v1/tenant/branches', outlet());
    expect(second.status).toBe(403);
    expect(second.body?.error).toMatchObject({
      code: 'PLAN_LIMIT_REACHED',
      details: { limit: 'maxBranches', max: 1, used: 1 },
    });

    const id = first.body?.data.branch.id as string;
    await client.post(`/api/v1/tenant/branches/${id}/archive`);
    expect((await client.post('/api/v1/tenant/branches', outlet())).status).toBe(201);
    const restore = await client.post(`/api/v1/tenant/branches/${id}/restore`);
    expect(restore.status).toBe(403);
    expect(restore.body?.error.code).toBe('PLAN_LIMIT_REACHED');
  });

  it('concurrent creates cannot exceed the limit', async () => {
    const { tenant, client } = await tenantWithMember({ subscription: { plan: 'starter' } });
    const results = await Promise.all(
      [1, 2, 3, 4].map(() => client.post('/api/v1/tenant/branches', outlet())),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 403, 403, 403]);
    const rows = await db.select().from(branches).where(eq(branches.tenantId, tenant.id)).all();
    expect(rows).toHaveLength(1);
    const created = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, tenant.id), eq(auditLogs.action, 'branch.created')))
      .all();
    expect(created).toHaveLength(1);
  });

  it('an upgrade raises the limit at once', async () => {
    const { tenant, client } = await tenantWithMember({ subscription: { plan: 'starter' } });
    await client.post('/api/v1/tenant/branches', outlet());
    expect((await client.post('/api/v1/tenant/branches', outlet())).status).toBe(403);
    await setSubscription(tenant.id, { plan: 'professional' });
    expect((await client.post('/api/v1/tenant/branches', outlet())).status).toBe(201);
  });
});

describe('staff limit', () => {
  // Professional is set to 2 seats for these tests only.
  async function twoSeatRestaurant() {
    await setPlanLimits('professional', { maxStaff: 2 });
    return tenantWithMember({ subscription: { plan: 'professional' } });
  }
  const restore = () => setPlanLimits('professional', { maxStaff: 40 });

  it('counts active members and open invitations; replacing, revoking and disabling free seats', async () => {
    try {
      const { client } = await twoSeatRestaurant();
      const invite = (to: string) =>
        client.post('/api/v1/tenant/members/invitations', {
          ...invitee(),
          email: to,
          role: 'waiter',
          allBranches: true,
        });
      const a = email();
      const first = await invite(a);
      expect(first.status).toBe(201);
      const full = await invite(email());
      expect(full.status).toBe(403);
      expect(full.body?.error.details).toEqual({ limit: 'maxStaff', max: 2, used: 2 });
      // A new invitation for the same email replaces the open one: no extra seat.
      expect((await invite(a)).status).toBe(201);

      const open = await client.get('/api/v1/tenant/members/invitations');
      const id = open.body?.data.invitations[0].id as string;
      await client.post(`/api/v1/tenant/members/invitations/${id}/revoke`);
      const b = await invite(email());
      expect(b.status).toBe(201);

      // B joins (its invitation already held the seat).
      const token = String(b.body?.data.acceptUrl).split('#token=')[1];
      const joined = await testClient().post('/api/v1/invitations/accept', {
        token,
        displayName: 'B',
        password: PASSWORD,
      });
      expect(joined.status).toBe(200);
      const members = await client.get('/api/v1/tenant/members');
      const waiter = (members.body?.data.members as { membershipId: string; role: string }[]).find(
        (m) => m.role === 'waiter',
      )!;

      expect((await invite(email())).status).toBe(403);
      expect(
        (await client.post(`/api/v1/tenant/members/${waiter.membershipId}/disable`)).status,
      ).toBe(200);
      expect((await invite(email())).status).toBe(201);
      const enable = await client.post(`/api/v1/tenant/members/${waiter.membershipId}/enable`);
      expect(enable.status).toBe(403);
      expect(enable.body?.error.code).toBe('PLAN_LIMIT_REACHED');
    } finally {
      await restore();
    }
  });

  it('an invitation cannot be accepted once members fill the plan', async () => {
    try {
      const { tenant, client } = await twoSeatRestaurant();
      const res = await client.post('/api/v1/tenant/members/invitations', {
        ...invitee(),
        email: email(),
        role: 'waiter',
        allBranches: true,
      });
      const token = String(res.body?.data.acceptUrl).split('#token=')[1];
      // Someone else joins by other means and the seats are now taken by members.
      const other = await createUser();
      await addMember(tenant.id, other.id, { role: 'counter' });
      const accept = await testClient().post('/api/v1/invitations/accept', {
        token,
        displayName: 'C',
        password: PASSWORD,
      });
      expect(accept.status).toBe(403);
      expect(accept.body?.error.code).toBe('PLAN_LIMIT_REACHED');
    } finally {
      await restore();
    }
  });

  it('concurrent invitations cannot exceed the limit', async () => {
    try {
      const { client } = await twoSeatRestaurant();
      const results = await Promise.all(
        [1, 2, 3].map(() =>
          client.post('/api/v1/tenant/members/invitations', {
            ...invitee(),
            email: email(),
            role: 'waiter',
            allBranches: true,
          }),
        ),
      );
      expect(results.map((r) => r.status).sort()).toEqual([201, 403, 403]);
    } finally {
      await restore();
    }
  });

  it('an expired subscription blocks joining and member changes but not disabling', async () => {
    const start = Date.UTC(2026, 8, 1);
    const clock = manualClock(start);
    const tenant = await createTenant(
      {},
      { plan: 'professional', currentPeriodEnd: start + DAY_MS },
    );
    const owner = await createUser();
    await addMember(tenant.id, owner.id);
    const staff = await createUser();
    const membership = await addMember(tenant.id, staff.id, { role: 'waiter' });
    let client = await signIn(owner.email, owner.password, testClient({ clock }));
    const res = await client.post('/api/v1/tenant/members/invitations', {
      ...invitee(),
      email: email(),
      role: 'waiter',
      allBranches: true,
    });
    const token = String(res.body?.data.acceptUrl).split('#token=')[1];

    // The subscription ran out (grace included) while the invitation is still open.
    await setSubscription(tenant.id, {
      plan: 'professional',
      currentPeriodEnd: start - (GRACE_DAYS + 1) * DAY_MS,
    });
    clock.advance(DAY_MS);
    client = await signIn(owner.email, owner.password, testClient({ clock }));
    const accept = await testClient({ clock }).post('/api/v1/invitations/accept', {
      token,
      displayName: 'D',
      password: PASSWORD,
    });
    expect(accept.status).toBe(402);
    expect(
      (await client.patch(`/api/v1/tenant/members/${membership.id}`, { role: 'counter' })).status,
    ).toBe(402);
    expect((await client.post(`/api/v1/tenant/members/${membership.id}/disable`)).status).toBe(200);
    expect((await client.post(`/api/v1/tenant/members/${membership.id}/enable`)).status).toBe(402);
  });
});

describe('Super Admin plan and subscription management', () => {
  it('lists every plan and edits one, with validation and an audit entry', async () => {
    const admin = await superAdmin();
    const list = await admin.get('/api/v1/platform/plans');
    expect(list.body?.data.plans).toHaveLength(3);
    const starter = await plan('starter');
    const path = `/api/v1/platform/plans/${starter.id}`;
    for (const body of [
      {},
      { priceMonthlyMinor: -1 },
      { priceMonthlyMinor: 1.5 },
      { limits: { maxBranches: 0 } },
      { features: ['qr_ordering', 'qr_ordering'] },
      { features: ['teleport'] },
      { code: 'gold' },
    ]) {
      expect((await admin.patch(path, body)).status, JSON.stringify(body)).toBe(422);
    }
    try {
      const res = await admin.patch(path, {
        priceMonthlyMinor: 129900,
        limits: { maxStaff: 12 },
        isPlaceholder: false,
      });
      expect(res.status).toBe(200);
      expect(res.body?.data.plan).toMatchObject({
        priceMonthlyMinor: 129900,
        isPlaceholder: false,
        limits: { maxStaff: 12, maxBranches: 1 },
      });
      const entry = await db
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.entityId, starter.id), eq(auditLogs.action, 'plan.updated')))
        .get();
      expect(entry?.data).toMatchObject({
        code: 'starter',
        changes: { priceMonthlyMinor: { from: 99900, to: 129900 }, maxStaff: { from: 10, to: 12 } },
      });
      expect((await admin.patch(`/api/v1/platform/plans/${newId()}`, { name: 'X' })).status).toBe(
        404,
      );
    } finally {
      await db
        .update(subscriptionPlans)
        .set({ priceMonthlyMinor: 99900, maxStaff: 10, isPlaceholder: true })
        .where(eq(subscriptionPlans.id, starter.id));
    }

    const { client: owner } = await tenantWithMember();
    expect((await owner.get('/api/v1/platform/plans')).status).toBe(403);
    expect((await owner.patch(path, { name: 'Hacked' })).status).toBe(403);
  });

  it('sets a subscription, validating the body and recording the change', async () => {
    const admin = await superAdmin();
    const tenant = await createTenant({}, null);
    const path = `/api/v1/platform/tenants/${tenant.id}/subscription`;
    expect((await admin.get(path)).body?.data).toMatchObject({
      status: 'none',
      subscription: null,
    });
    const now = Date.now();
    for (const body of [
      { status: 'active', planCode: 'starter', currentPeriodEnd: now + DAY_MS },
      { status: 'paid', planCode: 'starter' },
      { status: 'trialing', planCode: 'gold', trialEndsAt: now + DAY_MS },
      { status: 'trialing', planCode: 'starter', trialEndsAt: now + 20 * 366 * DAY_MS },
    ]) {
      expect((await admin.put(path, body)).status, JSON.stringify(body)).toBe(422);
    }
    const trial = await admin.put(path, {
      status: 'trialing',
      planCode: 'starter',
      trialEndsAt: now + 3 * DAY_MS,
    });
    expect(trial.body?.data.status).toBe('trialing');
    const active = await admin.put(path, {
      status: 'active',
      planCode: 'enterprise',
      billingPeriod: 'yearly',
      currentPeriodEnd: now + 365 * DAY_MS,
    });
    expect(active.body?.data.subscription).toMatchObject({
      plan: { code: 'enterprise' },
      storedStatus: 'active',
    });
    const log = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, tenant.id), eq(auditLogs.action, 'subscription.changed')))
      .all();
    expect(log).toHaveLength(2);
    expect(log[1]?.data).toMatchObject({
      changes: {
        plan: { from: 'starter', to: 'enterprise' },
        status: { from: 'trialing', to: 'active' },
      },
    });
    expect(
      (
        await admin.put(`/api/v1/platform/tenants/${newId()}/subscription`, {
          status: 'trialing',
          planCode: 'starter',
          trialEndsAt: now + DAY_MS,
        })
      ).status,
    ).toBe(404);

    const { client: owner } = await tenantWithMember();
    expect(
      (
        await owner.put(path, {
          status: 'active',
          planCode: 'enterprise',
          billingPeriod: 'yearly',
          currentPeriodEnd: now + DAY_MS,
        })
      ).status,
    ).toBe(403);
  });
});

describe('batch assertions', () => {
  it('let the batch run when the condition holds and abort all of it when not', async () => {
    const tenant = await createTenant();
    const mark = (name: string) =>
      db.update(tenants).set({ name }).where(eq(tenants.id, tenant.id));
    await db.batch([batchAssertion(db, 'ok', sql`1 = 1`), mark('Passed')]);
    expect((await db.select().from(tenants).where(eq(tenants.id, tenant.id)).get())?.name).toBe(
      'Passed',
    );
    const error = await db
      .batch([mark('Should roll back'), batchAssertion(db, 'no', sql`1 = 0`)])
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(isBatchAssertionFailure(error)).toBe(true);
    expect((await db.select().from(tenants).where(eq(tenants.id, tenant.id)).get())?.name).toBe(
      'Passed',
    );
    expect(await env.DB.prepare('SELECT count(*) AS n FROM batch_assertions').first('n')).toBe(0);
  });
});
