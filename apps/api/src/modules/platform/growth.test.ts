import { env } from 'cloudflare:workers';
import {
  istDayKey,
  istMonthKey,
  type PasswordResetLinkDto,
  type PlatformInsightsDto,
  type PlatformTenantDetailDto,
  type TenantDashboardDto,
  type TenantInsightsDto,
} from '@dinegrid/shared';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { auditLogs, passwordResetTokens } from '../../db/schema';
import { billAtTable, fakeRazorpay, phoneAt } from '../../../test/helpers/gateway';
import { testClient } from '../../../test/helpers/http';
import { setup } from '../../../test/helpers/orders';
import { addMember, signIn, tenantWithMember } from '../../../test/helpers/tenants';
import { createUser } from '../../../test/helpers/users';

/** Super Admin growth figures and password reset links (owner request). */

const db = createDb(env.DB);
const BASE = '/api/v1/platform';

async function superAdmin() {
  const user = await createUser({ platformRole: 'super_admin' });
  return { user, client: await signIn(user.email, user.password) };
}

describe('growth insights', () => {
  it('shows one restaurant’s sales, orders, dishes and setup, and the platform totals', async () => {
    const base = await setup();
    const phone = await phoneAt(base.tokens[0] as string, fakeRazorpay().factory);
    const first = await billAtTable(base.owner, phone, base.menu);
    // A second table the same day: days are added up, not one row per order (regression).
    const phone2 = await phoneAt(base.tokens[1] as string, fakeRazorpay().factory);
    const second = await billAtTable(base.owner, phone2, base.menu);
    const sales = first.totals.totalMinor + second.totals.totalMinor;
    const { client: admin } = await superAdmin();

    const dash = (await base.owner.get('/api/v1/tenant/dashboard')).body
      ?.data as TenantDashboardDto;
    expect(dash.days.at(-1)).toMatchObject({ orders: 2, salesMinor: sales });

    const res = await admin.get(`${BASE}/tenants/${base.tenant.id}/insights`);
    expect(res.status).toBe(200);
    const t = res.body?.data.insights as TenantInsightsDto;
    expect(t.days).toHaveLength(30);
    expect(t.months).toHaveLength(6);
    const today = istDayKey(Date.now());
    expect(t.days.at(-1)).toMatchObject({ period: today, orders: 2, salesMinor: sales });
    expect(t.months.at(-1)).toMatchObject({ period: istMonthKey(Date.now()), orders: 2 });
    expect(t.last30Days).toMatchObject({
      orders: 2,
      salesMinor: sales,
      averageBillMinor: Math.round(sales / 2),
      tradingDays: 1,
      collectedMinor: 0,
    });
    expect(t.previous30Days).toEqual({ orders: 0, salesMinor: 0 });
    expect(t.allTime.orders).toBe(2);
    expect(t.setup.outlets).toBe(1);
    expect(t.setup.dishes).toBeGreaterThan(0);
    expect(t.topDishes[0]).toMatchObject({ quantity: 6 });
    expect(t.lastSignInAt).not.toBeNull();

    const all = await admin.get(`${BASE}/insights`);
    expect(all.status).toBe(200);
    const p = all.body?.data.insights as PlatformInsightsDto;
    expect(p.days).toHaveLength(30);
    expect(p.months).toHaveLength(6);
    expect(p.restaurants.total).toBeGreaterThan(0);
    expect(p.restaurants.activeLast7Days).toBeGreaterThan(0);
    // Registered today through sign-up (test factories use a fixed date).
    const reg = await testClient({ ip: '10.8.0.9' }).post('/api/v1/registration', {
      restaurantName: 'Growth Cafe',
      slug: `growth-cafe-${Date.now()}`,
      ownerName: 'Asha',
      email: `growth-${Date.now()}@example.com`,
      password: 'a long enough password',
      phone: '+919876543210',
    });
    expect(reg.status).toBe(201);
    const after = (await admin.get(`${BASE}/insights`)).body?.data.insights as PlatformInsightsDto;
    expect(after.days.at(-1)?.newRestaurants).toBe((p.days.at(-1)?.newRestaurants ?? 0) + 1);
    expect(after.restaurants.total).toBe(p.restaurants.total + 1);
    expect(p.topRestaurants.some((r) => r.tenantId === base.tenant.id)).toBe(true);
    expect(p.subscriptions.byStatus.length).toBeGreaterThan(0);

    // Owners never reach the platform figures, and a made-up id is not found.
    expect((await base.owner.get(`${BASE}/insights`)).status).toBe(403);
    expect((await admin.get(`${BASE}/tenants/not-an-id/insights`)).status).toBe(404);
  });
});

describe('password reset links', () => {
  it('a link sets a new password once, signs the person out everywhere and is audited', async () => {
    const { tenant, user, client: ownerSession } = await tenantWithMember();
    const { user: adminUser, client: admin } = await superAdmin();

    const detail = (await admin.get(`${BASE}/tenants/${tenant.id}`)).body?.data
      .tenant as PlatformTenantDetailDto;
    expect(detail.members.map((m) => m.email)).toContain(user.email);

    const made = await admin.post(`${BASE}/tenants/${tenant.id}/password-reset-links`, {
      userId: user.id,
    });
    expect(made.status).toBe(201);
    const link = made.body?.data.link as PasswordResetLinkDto;
    expect(link.user.email).toBe(user.email);
    expect(link.url).toMatch(/\/reset-password#token=[\w-]{40,}$/);
    const token = link.url.split('#token=')[1] as string;
    // Only a hash is stored.
    const stored = await db
      .select()
      .from(passwordResetTokens)
      .where(eq(passwordResetTokens.userId, user.id))
      .all();
    expect(stored).toHaveLength(1);
    expect(JSON.stringify(stored)).not.toContain(token);

    // A second link ends the first.
    const second = (
      await admin.post(`${BASE}/tenants/${tenant.id}/password-reset-links`, { userId: user.id })
    ).body?.data.link as PasswordResetLinkDto;
    const newToken = second.url.split('#token=')[1] as string;
    const anon = testClient();
    const old = await anon.post('/api/v1/auth/reset-password', {
      token,
      newPassword: 'a brand new password',
    });
    expect(old.status).toBe(400);

    const used = await anon.post('/api/v1/auth/reset-password', {
      token: newToken,
      newPassword: 'a brand new password',
    });
    expect(used.status).toBe(200);
    // Used once only; old sessions are signed out; the new password works.
    const again = await anon.post('/api/v1/auth/reset-password', {
      token: newToken,
      newPassword: 'another new password',
    });
    expect(again.status).toBe(400);
    expect((await ownerSession.get('/api/v1/auth/me')).status).toBe(401);
    await signIn(user.email, 'a brand new password');

    const audit = await db.select().from(auditLogs).where(eq(auditLogs.entityId, user.id)).all();
    const made1 = audit.filter((a) => a.action === 'auth.password_reset_link_created');
    expect(made1).toHaveLength(2);
    expect(made1[0]).toMatchObject({ tenantId: tenant.id, actorUserId: adminUser.id });
    expect(JSON.stringify(made1)).not.toContain(token);
    expect(audit.filter((a) => a.action === 'auth.password_reset')).toHaveLength(1);
  });

  it('refuses people outside the restaurant, Super Admins, owners and expired links', async () => {
    const { tenant, client: owner } = await tenantWithMember();
    const other = await tenantWithMember();
    const { user: otherAdmin } = await superAdmin();
    await addMember(tenant.id, otherAdmin.id);
    const { client: admin } = await superAdmin();
    const post = (userId: string) =>
      admin.post(`${BASE}/tenants/${tenant.id}/password-reset-links`, { userId });

    expect((await post(other.user.id)).status).toBe(404);
    expect((await post(otherAdmin.id)).status).toBe(403);
    expect(
      (
        await owner.post(`${BASE}/tenants/${tenant.id}/password-reset-links`, {
          userId: other.user.id,
        })
      ).status,
    ).toBe(403);

    // An expired link does nothing.
    const fresh = await tenantWithMember();
    const link = (
      await admin.post(`${BASE}/tenants/${fresh.tenant.id}/password-reset-links`, {
        userId: fresh.user.id,
      })
    ).body?.data.link as PasswordResetLinkDto;
    await db
      .update(passwordResetTokens)
      .set({ createdAt: 1, expiresAt: 2 })
      .where(eq(passwordResetTokens.userId, fresh.user.id));
    const res = await testClient().post('/api/v1/auth/reset-password', {
      token: link.url.split('#token=')[1],
      newPassword: 'a brand new password',
    });
    expect(res.status).toBe(400);
    // A too-short password is a validation error, before the link is looked at.
    const short = await testClient().post('/api/v1/auth/reset-password', {
      token: 'x'.repeat(43),
      newPassword: 'short',
    });
    expect(short.status).toBe(422);
  });
});
