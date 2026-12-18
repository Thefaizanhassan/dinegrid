import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { authSessions, memberships } from '../../db/schema';
import { newId } from '../../lib/id';
import { ok } from '../../lib/response';
import { requireTenant, tenantContext } from '../../middleware/tenant';
import { testClient } from '../../../test/helpers/http';
import { addMember, createTenant, signIn, tenantWithMember } from '../../../test/helpers/tenants';
import { createUser } from '../../../test/helpers/users';

const db = createDb(env.DB);

/** A client whose app has an extra route that only `active` tenants may use. */
function activeOnlyClient() {
  return testClient({
    configure: (app) => {
      app.get('/api/v1/_test/active-only', tenantContext(), (c) => ok(c, requireTenant(c)));
    },
  });
}

async function sessionTenant(userId: string) {
  const rows = await db.select().from(authSessions).where(eq(authSessions.userId, userId)).all();
  return rows.map((r) => r.activeTenantId);
}

describe('active tenant at sign-in', () => {
  it('is the only restaurant of a single-restaurant user', async () => {
    const { tenant, client } = await tenantWithMember();
    const me = await client.get('/api/v1/auth/me');
    expect(me.body?.data.activeTenantId).toBe(tenant.id);
    expect(me.body?.data.memberships).toEqual([
      expect.objectContaining({ tenantId: tenant.id, role: 'owner', tenantStatus: 'active' }),
    ]);
    const summary = await client.get('/api/v1/tenant');
    expect(summary.status).toBe(200);
    expect(summary.body?.data.tenant).toMatchObject({ id: tenant.id, slug: tenant.slug });
  });

  it('is left unset for users of several restaurants, who must choose', async () => {
    const user = await createUser();
    const a = await createTenant();
    const b = await createTenant();
    await addMember(a.id, user.id);
    await addMember(b.id, user.id, { role: 'waiter', allBranches: false });
    const client = await signIn(user.email, user.password);

    const me = await client.get('/api/v1/auth/me');
    expect(me.body?.data.activeTenantId).toBeNull();
    expect(me.body?.data.memberships.map((m: { tenantId: string }) => m.tenantId)).toEqual([
      a.id,
      b.id,
    ]);
    const blocked = await client.get('/api/v1/tenant');
    expect(blocked.status).toBe(403);
    expect(blocked.body?.error.details).toEqual({ reason: 'no_active_tenant' });

    const switched = await client.post('/api/v1/auth/switch-tenant', { tenantId: b.id });
    expect(switched.status).toBe(200);
    expect(switched.body?.data.membership).toMatchObject({ tenantId: b.id, role: 'waiter' });
    expect((await client.get('/api/v1/tenant')).body?.data).toMatchObject({
      tenant: { id: b.id },
      membership: { role: 'waiter', allBranches: false },
    });
    expect((await client.get('/api/v1/auth/me')).body?.data.activeTenantId).toBe(b.id);
  });

  it('is unset for a Super Admin without memberships', async () => {
    const admin = await createUser({ platformRole: 'super_admin' });
    const client = await signIn(admin.email, admin.password);
    const me = await client.get('/api/v1/auth/me');
    expect(me.body?.data).toMatchObject({ activeTenantId: null, memberships: [] });
    expect((await client.get('/api/v1/tenant')).status).toBe(403);
  });

  it('ignores disabled memberships and closed restaurants', async () => {
    const user = await createUser();
    const live = await createTenant();
    const closed = await createTenant({ status: 'closed' });
    const left = await createTenant();
    await addMember(live.id, user.id);
    await addMember(closed.id, user.id);
    await addMember(left.id, user.id, { status: 'disabled' });
    const client = await signIn(user.email, user.password);

    const me = await client.get('/api/v1/auth/me');
    expect(me.body?.data.activeTenantId).toBe(live.id);
    expect(me.body?.data.memberships).toHaveLength(1);
  });
});

describe('POST /api/v1/auth/switch-tenant', () => {
  it('answers 404 for a restaurant the user does not belong to, or that does not exist', async () => {
    const { client } = await tenantWithMember();
    const other = await createTenant();

    const foreign = await client.post('/api/v1/auth/switch-tenant', { tenantId: other.id });
    const missing = await client.post('/api/v1/auth/switch-tenant', { tenantId: newId() });
    expect(foreign.status).toBe(404);
    expect(missing.status).toBe(404);
    // Identical answers: the response does not reveal that `other` exists.
    expect(foreign.body?.error.message).toBe(missing.body?.error.message);
  });

  it('refuses disabled memberships and closed restaurants', async () => {
    const { client, user } = await tenantWithMember();
    const closed = await createTenant({ status: 'closed' });
    const left = await createTenant();
    await addMember(closed.id, user.id);
    await addMember(left.id, user.id, { status: 'disabled' });
    for (const tenantId of [closed.id, left.id]) {
      expect((await client.post('/api/v1/auth/switch-tenant', { tenantId })).status).toBe(404);
    }
  });

  it('validates the id and requires a session', async () => {
    const { client } = await tenantWithMember();
    expect((await client.post('/api/v1/auth/switch-tenant', { tenantId: 'x' })).status).toBe(422);
    const anonymous = await testClient().post('/api/v1/auth/switch-tenant', { tenantId: newId() });
    expect(anonymous.status).toBe(401);
  });
});

describe('tenant context', () => {
  it('ignores tenant ids supplied by the browser in headers, query or body', async () => {
    const { tenant, client } = await tenantWithMember();
    const other = await createTenant();
    const res = await client.get(`/api/v1/tenant?tenantId=${other.id}&tenant_id=${other.id}`, {
      'x-tenant-id': other.id,
    });
    expect(res.status).toBe(200);
    expect(res.body?.data.tenant.id).toBe(tenant.id);
  });

  it('lets a pending or suspended restaurant see its summary but nothing else', async () => {
    for (const [status, reason] of [
      ['pending', 'tenant_pending'],
      ['suspended', 'tenant_suspended'],
    ] as const) {
      const tenant = await createTenant({ status });
      const user = await createUser();
      await addMember(tenant.id, user.id);
      const client = await signIn(user.email, user.password, activeOnlyClient());

      const summary = await client.get('/api/v1/tenant');
      expect(summary.status).toBe(200);
      expect(summary.body?.data.tenant.status).toBe(status);

      const blocked = await client.get('/api/v1/_test/active-only');
      expect(blocked.status).toBe(403);
      expect(blocked.body?.error.details).toEqual({ reason });
    }
  });

  it('takes effect immediately when a membership is disabled, and clears the choice', async () => {
    const { client, membership, user } = await tenantWithMember();
    expect((await client.get('/api/v1/tenant')).status).toBe(200);

    await db
      .update(memberships)
      .set({ status: 'disabled' })
      .where(eq(memberships.id, membership.id));

    const res = await client.get('/api/v1/tenant');
    expect(res.status).toBe(403);
    expect(res.body?.error.details).toEqual({ reason: 'no_active_tenant' });
    expect(await sessionTenant(user.id)).toEqual([null]);
    expect((await client.get('/api/v1/auth/me')).body?.data.memberships).toEqual([]);
  });

  it('refuses anonymous requests with 401', async () => {
    expect((await testClient().get('/api/v1/tenant')).status).toBe(401);
  });

  it('gives each of two restaurants only its own context', async () => {
    const a = await tenantWithMember();
    const b = await tenantWithMember();
    const viewA = await a.client.get('/api/v1/tenant');
    const viewB = await b.client.get('/api/v1/tenant');
    expect(viewA.body?.data.tenant.id).toBe(a.tenant.id);
    expect(viewB.body?.data.tenant.id).toBe(b.tenant.id);
    // A cannot move its session into B.
    expect(
      (await a.client.post('/api/v1/auth/switch-tenant', { tenantId: b.tenant.id })).status,
    ).toBe(404);
    expect((await a.client.get('/api/v1/tenant')).body?.data.tenant.id).toBe(a.tenant.id);
  });
});
