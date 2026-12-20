import { env } from 'cloudflare:workers';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { auditLogs, tenants, users } from '../../db/schema';
import { newId } from '../../lib/id';
import { verifyPassword } from '../auth/password';
import { testClient } from '../../../test/helpers/http';
import { addMember, createTenant, signIn, tenantWithMember } from '../../../test/helpers/tenants';
import { createUser, TEST_PASSWORD } from '../../../test/helpers/users';
import {
  hashPassword as scriptHash,
  normalizeEmail,
  superAdminSql,
  uuidV7,
  validateInput,
  verifySql,
} from '../../../scripts/lib/super-admin.mjs';
import { auditEntryIf, type AuditActor } from '../audit/service';
import { containsPattern } from './service';

const db = createDb(env.DB);
const BASE = '/api/v1/platform';

async function superAdmin() {
  const user = await createUser({ platformRole: 'super_admin' });
  return { user, client: await signIn(user.email, user.password) };
}

async function auditFor(entityId: string) {
  return db.select().from(auditLogs).where(eq(auditLogs.entityId, entityId)).all();
}

describe('platform access', () => {
  it('refuses signed-out callers and ordinary users, including restaurant owners', async () => {
    const anon = await testClient().get(`${BASE}/tenants`);
    expect(anon.status).toBe(401);
    const { client } = await tenantWithMember();
    for (const path of ['/tenants', '/audit-logs']) {
      const res = await client.get(`${BASE}${path}`);
      expect(res.status).toBe(403);
    }
    const tenant = await createTenant({ status: 'pending' });
    const res = await client.post(`${BASE}/tenants/${tenant.id}/approve`, {});
    expect(res.status).toBe(403);
    expect((await db.select().from(tenants).where(eq(tenants.id, tenant.id)).get())?.status).toBe(
      'pending',
    );
  });
});

describe('tenant list and detail', () => {
  it('lists newest first with owner details, filters and cursor pagination', async () => {
    const { client } = await superAdmin();
    const marker = `zq${Math.random().toString(36).slice(2, 8)}`;
    const created = [];
    for (let i = 0; i < 3; i++) {
      const t = await createTenant({
        name: `${marker} Kitchen ${i}`,
        status: i === 0 ? 'pending' : 'active',
      });
      const owner = await createUser({
        displayName: `Owner ${i}`,
        phoneE164: i === 2 ? '+919812345678' : null,
      });
      await addMember(t.id, owner.id);
      created.push({ t, owner });
    }

    const page1 = await client.get(`${BASE}/tenants?q=${marker}&limit=2`);
    expect(page1.status).toBe(200);
    expect(page1.res.headers.get('cache-control')).toBe('no-store');
    expect(page1.body?.data.tenants.map((t: { id: string }) => t.id)).toEqual([
      created[2]!.t.id,
      created[1]!.t.id,
    ]);
    expect(page1.body?.data.tenants[0]).toMatchObject({
      ownerName: 'Owner 2',
      ownerEmail: created[2]!.owner.email,
      ownerPhone: '+919812345678',
      status: 'active',
    });
    const cursor = page1.body?.meta.nextCursor;
    expect(cursor).toBe(created[1]!.t.id);

    const page2 = await client.get(`${BASE}/tenants?q=${marker}&limit=2&cursor=${cursor}`);
    expect(page2.body?.data.tenants.map((t: { id: string }) => t.id)).toEqual([created[0]!.t.id]);
    expect(page2.body?.meta.nextCursor).toBeNull();

    const pending = await client.get(`${BASE}/tenants?q=${marker}&status=pending`);
    expect(pending.body?.data.tenants).toHaveLength(1);

    const byEmail = await client.get(
      `${BASE}/tenants?q=${encodeURIComponent(created[1]!.owner.email)}`,
    );
    expect(byEmail.body?.data.tenants.map((t: { id: string }) => t.id)).toEqual([created[1]!.t.id]);
  });

  it('treats LIKE wildcards in the search as plain text', async () => {
    const { client } = await superAdmin();
    await createTenant({ name: 'Hundred Percent Cafe' });
    const res = await client.get(`${BASE}/tenants?q=${encodeURIComponent('%')}`);
    expect(res.status).toBe(200);
    for (const t of res.body?.data.tenants ?? [])
      expect(t.name.includes('%') || t.slug.includes('%')).toBe(true);
    expect(containsPattern('50%_off\\')).toBe('%50\\%\\_off\\\\%');
  });

  it('validates the query', async () => {
    const { client } = await superAdmin();
    for (const q of [
      'limit=0',
      'limit=500',
      'cursor=nope',
      'status=deleted',
      `q=${'x'.repeat(41)}`,
    ]) {
      const res = await client.get(`${BASE}/tenants?${q}`);
      expect(res.status, q).toBe(422);
    }
    // 40 multi-byte characters would make a LIKE pattern D1 refuses: a 422, not a 500.
    const res = await client.get(`${BASE}/tenants?q=${encodeURIComponent('क'.repeat(20))}`);
    expect(res.status).toBe(422);
  });

  it('shows one restaurant with member and outlet counts', async () => {
    const { client } = await superAdmin();
    const { tenant } = await tenantWithMember();
    const res = await client.get(`${BASE}/tenants/${tenant.id}`);
    expect(res.status).toBe(200);
    expect(res.body?.data.tenant).toMatchObject({ id: tenant.id, memberCount: 1, branchCount: 0 });
    expect((await client.get(`${BASE}/tenants/${newId()}`)).status).toBe(404);
    expect((await client.get(`${BASE}/tenants/not-a-uuid`)).status).toBe(404);
  });
});

describe('approve, suspend, reactivate', () => {
  it('moves a restaurant through its states and audits each change', async () => {
    const { user: admin, client } = await superAdmin();
    const tenant = await createTenant({ status: 'pending' });

    const approve = await client.post(`${BASE}/tenants/${tenant.id}/approve`, { note: 'KYC ok' });
    expect(approve.status).toBe(200);
    expect(approve.body?.data.tenant.status).toBe('active');

    const suspend = await client.post(`${BASE}/tenants/${tenant.id}/suspend`, {
      reason: 'Unpaid invoices',
    });
    expect(suspend.body?.data.tenant.status).toBe('suspended');

    const reactivate = await client.post(`${BASE}/tenants/${tenant.id}/reactivate`, {});
    expect(reactivate.body?.data.tenant.status).toBe('active');

    const entries = await auditFor(tenant.id);
    expect(entries.map((e) => [e.action, e.data])).toEqual([
      ['tenant.approved', { from: 'pending', to: 'active', note: 'KYC ok' }],
      ['tenant.suspended', { from: 'active', to: 'suspended', reason: 'Unpaid invoices' }],
      ['tenant.reactivated', { from: 'suspended', to: 'active' }],
    ]);
    for (const e of entries) {
      expect(e).toMatchObject({ tenantId: tenant.id, actorUserId: admin.id, entityType: 'tenant' });
      expect(e.requestId).toBeTruthy();
    }
  });

  it('refuses transitions from the wrong state with 409 and writes nothing', async () => {
    const { client } = await superAdmin();
    const active = await createTenant({ status: 'active' });
    const closed = await createTenant({ status: 'closed' });
    const cases: [string, string, unknown][] = [
      [active.id, 'approve', {}],
      [active.id, 'reactivate', {}],
      [closed.id, 'suspend', { reason: 'abc' }],
      [closed.id, 'approve', {}],
    ];
    for (const [id, action, body] of cases) {
      const res = await client.post(`${BASE}/tenants/${id}/${action}`, body);
      expect(res.status, action).toBe(409);
    }
    expect(await auditFor(active.id)).toEqual([]);
    expect(await auditFor(closed.id)).toEqual([]);
  });

  it('requires a suspension reason and rejects unknown fields', async () => {
    const { client } = await superAdmin();
    const tenant = await createTenant();
    expect((await client.post(`${BASE}/tenants/${tenant.id}/suspend`, {})).status).toBe(422);
    expect(
      (await client.post(`${BASE}/tenants/${tenant.id}/suspend`, { reason: ' ' })).status,
    ).toBe(422);
    expect(
      (await client.post(`${BASE}/tenants/${tenant.id}/approve`, { status: 'active' })).status,
    ).toBe(422);
    expect(
      (await client.post(`${BASE}/tenants/${newId()}/suspend`, { reason: 'abc' })).status,
    ).toBe(404);
  });

  it('lets only one of two simultaneous approvals succeed, with one audit entry', async () => {
    const a = await superAdmin();
    const b = await superAdmin();
    const tenant = await createTenant({ status: 'pending' });
    const results = await Promise.all([
      a.client.post(`${BASE}/tenants/${tenant.id}/approve`, {}),
      b.client.post(`${BASE}/tenants/${tenant.id}/approve`, {}),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await auditFor(tenant.id)).toHaveLength(1);
  });

  it('writes a conditional audit entry only when the update in the same batch changed a row', async () => {
    const tenant = await createTenant({ status: 'active' });
    const actor: AuditActor = { userId: null, ip: null, requestId: null };
    const event = {
      tenantId: tenant.id,
      action: 'tenant.suspended',
      entityType: 'tenant',
      entityId: tenant.id,
    } as const;
    const noop = db
      .update(tenants)
      .set({ updatedAt: 1 })
      .where(sql`0`);
    await db.batch([noop, auditEntryIf(db, actor, event, 5, sql`changes() = 1`)]);
    expect(await auditFor(tenant.id)).toHaveLength(0);
    const real = db
      .update(tenants)
      .set({ updatedAt: Date.UTC(2026, 0, 2) })
      .where(eq(tenants.id, tenant.id));
    await db.batch([real, auditEntryIf(db, actor, event, 5, sql`changes() = 1`)]);
    expect(await auditFor(tenant.id)).toHaveLength(1);
  });

  it('cuts a suspended restaurant off from its tenant routes', async () => {
    const { client: admin } = await superAdmin();
    const { tenant, client } = await tenantWithMember();
    expect((await client.get('/api/v1/tenant/branches')).status).toBe(200);
    await admin.post(`${BASE}/tenants/${tenant.id}/suspend`, { reason: 'Fraud review' });
    const res = await client.get('/api/v1/tenant/branches');
    expect(res.status).toBe(403);
    expect(res.body?.error.details.reason).toBe('tenant_suspended');
  });
});

describe('audit log endpoints', () => {
  it('Super Admin sees every tenant, filtered and paged', async () => {
    const { client } = await superAdmin();
    const t1 = await createTenant({ status: 'pending' });
    const t2 = await createTenant({ status: 'pending' });
    await client.post(`${BASE}/tenants/${t1.id}/approve`, {});
    await client.post(`${BASE}/tenants/${t2.id}/approve`, {});

    const one = await client.get(`${BASE}/audit-logs?tenantId=${t1.id}`);
    expect(one.body?.data.entries.map((e: { entityId: string }) => e.entityId)).toEqual([t1.id]);
    expect(one.body?.data.entries[0]).toMatchObject({ action: 'tenant.approved' });
    expect(one.body?.data.entries[0].actorEmail).toBeTruthy();

    const paged = await client.get(`${BASE}/audit-logs?action=tenant.approved&limit=1`);
    expect(paged.body?.data.entries).toHaveLength(1);
    expect(paged.body?.data.entries[0].entityId).toBe(t2.id);
    const next = await client.get(
      `${BASE}/audit-logs?action=tenant.approved&limit=1&cursor=${paged.body?.meta.nextCursor}`,
    );
    expect(next.body?.data.entries[0].entityId).toBe(t1.id);
    expect((await client.get(`${BASE}/audit-logs?action=nope`)).status).toBe(422);
  });

  it('a restaurant sees only its own entries, and only owners/managers covering every outlet', async () => {
    const a = await tenantWithMember();
    const b = await tenantWithMember();
    await a.client.post('/api/v1/tenant/branches', {
      name: 'Main',
      code: 'MAIN',
      addressLine1: '1 MG Road',
      city: 'Bengaluru',
      stateCode: '29',
      postalCode: '560001',
    });
    await b.client.post('/api/v1/tenant/branches', {
      name: 'Other',
      code: 'OTH',
      addressLine1: '2 MG Road',
      city: 'Bengaluru',
      stateCode: '29',
      postalCode: '560001',
    });

    const res = await a.client.get('/api/v1/tenant/audit-logs');
    expect(res.status).toBe(200);
    const entries = res.body?.data.entries as { tenantId: string; action: string }[];
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((e) => e.tenantId === a.tenant.id)).toBe(true);
    expect(entries.map((e) => e.action)).toContain('branch.created');

    // A tenantId in the query is ignored for restaurants: the session decides.
    const spoof = await a.client.get(`/api/v1/tenant/audit-logs?tenantId=${b.tenant.id}`);
    expect(
      (spoof.body?.data.entries as { tenantId: string }[]).every((e) => e.tenantId === a.tenant.id),
    ).toBe(true);

    const cashier = await createUser();
    await addMember(a.tenant.id, cashier.id, { role: 'waiter', allBranches: true });
    const cashierClient = await signIn(cashier.email, cashier.password);
    expect((await cashierClient.get('/api/v1/tenant/audit-logs')).status).toBe(403);

    const scoped = await createUser();
    await addMember(a.tenant.id, scoped.id, { role: 'restaurant_manager', allBranches: false });
    const scopedClient = await signIn(scoped.email, scoped.password);
    expect((await scopedClient.get('/api/v1/tenant/audit-logs')).status).toBe(403);

    const manager = await createUser();
    await addMember(a.tenant.id, manager.id, { role: 'restaurant_manager', allBranches: true });
    const managerClient = await signIn(manager.email, manager.password);
    expect((await managerClient.get('/api/v1/tenant/audit-logs')).status).toBe(200);
  });
});

describe('create-super-admin script helpers', () => {
  it('hashes passwords the API can verify', async () => {
    const hash = await scriptHash('a long enough password');
    expect(hash).toMatch(/^pbkdf2_sha256\$100000\$[\w-]{22}\$[\w-]{43}$/);
    expect(await verifyPassword('a long enough password', hash)).toEqual({
      valid: true,
      needsRehash: false,
    });
    expect((await verifyPassword('wrong password!', hash)).valid).toBe(false);
  });

  it('makes UUIDv7 ids', () => {
    const id = uuidV7(Date.UTC(2026, 0, 1));
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(parseInt(id.replaceAll('-', '').slice(0, 12), 16)).toBe(Date.UTC(2026, 0, 1));
  });

  it('validates input', () => {
    expect(validateInput({ email: 'a@b.co', name: 'Admin', password: 'x'.repeat(10) })).toEqual([]);
    expect(validateInput({ email: 'nope', name: '', password: 'short' })).toHaveLength(3);
    expect(validateInput({ email: 'a@b.co', promote: true })).toEqual([]);
  });

  it('creates a Super Admin who can sign in and use the platform API', async () => {
    const email = `  Root-${newId().slice(-8)}@Example.com `;
    const now = Date.now();
    const statement = superAdminSql({
      email,
      name: "O'Brien Admin",
      passwordHash: await scriptHash(TEST_PASSWORD),
      id: uuidV7(now),
      now,
      promote: false,
    });
    await env.DB.prepare(statement).run();
    const row = await env.DB.prepare(verifySql(email)).first();
    expect(row).toEqual({
      email: normalizeEmail(email),
      platform_role: 'super_admin',
      status: 'active',
    });
    const client = await signIn(normalizeEmail(email), TEST_PASSWORD);
    expect((await client.get(`${BASE}/tenants`)).status).toBe(200);

    // Running it again for the same email fails on the unique index.
    await expect(
      env.DB.prepare(statement.replace(/'[0-9a-f-]{36}'/, `'${uuidV7()}'`)).run(),
    ).rejects.toThrow();
  });

  it('promotes an existing account without touching its password', async () => {
    const user = await createUser();
    await env.DB.prepare(
      superAdminSql({ email: user.email.toUpperCase(), now: Date.now(), promote: true }),
    ).run();
    const after = await db.select().from(users).where(eq(users.id, user.id)).get();
    expect(after).toMatchObject({ platformRole: 'super_admin', passwordHash: user.passwordHash });
  });
});
