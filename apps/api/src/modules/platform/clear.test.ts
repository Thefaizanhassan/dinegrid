import { env } from 'cloudflare:workers';
import { and, eq, isNull } from 'drizzle-orm';
import { getTableConfig, type SQLiteTable } from 'drizzle-orm/sqlite-core';
import { describe, expect, it } from 'vitest';
import {
  billSitting,
  G,
  guest,
  place,
  sampleOrder,
  setup,
  staff,
  T,
} from '../../../test/helpers/orders';
import { addMember, signIn, tenantWithMember } from '../../../test/helpers/tenants';
import { createUser } from '../../../test/helpers/users';
import { createDb } from '../../db/client';
import { auditLogs, diningSessions, memberships, tenants, users } from '../../db/schema';
import { newId } from '../../lib/id';
import { tenantTables } from './clear';

/** Clearing a restaurant's data for good (D-230). */

const db = createDb(env.DB);
const P = '/api/v1/platform';

async function superAdmin() {
  const user = await createUser({ platformRole: 'super_admin' });
  return { user, client: await signIn(user.email, user.password) };
}
const REASON = 'The owner asked for it in writing';

/** Rows of a tenant in every table of the live database that has a tenant_id. */
async function rowsLeft(tenantId: string) {
  const { results } = await env.DB.prepare(
    `SELECT m.name AS name FROM sqlite_master m JOIN pragma_table_info(m.name) c
     WHERE m.type = 'table' AND c.name = 'tenant_id'`,
  ).all<{ name: string }>();
  const counts: Record<string, number> = {};
  for (const { name } of results) {
    const row = await env.DB.prepare(`SELECT count(*) AS n FROM "${name}" WHERE tenant_id = ?`)
      .bind(tenantId)
      .first<{ n: number }>();
    if (row && row.n > 0) counts[name] = row.n;
  }
  return { tables: results.map((r) => r.name).sort(), counts };
}

/** A restaurant that has served, billed and been paid, with staff, a photo and feedback. */
async function busyRestaurant() {
  const s = await setup();
  const waiter = await staff(s.tenant.id, 'waiter', [s.branchId]);
  const phone = await guest(s.tokens[0] ?? '', 'Ravi');
  expect((await place(phone, sampleOrder(s.menu))).status).toBe(201);
  const list = await s.owner.get(`${T}/branches/${s.branchId}/orders`);
  const orderId = list.body?.data.orders[0].id as string;
  expect((await s.owner.post(`${T}/orders/${orderId}/confirm`, {})).status).toBe(200);
  await phone.post(`${G}/assistance`, { kind: 'call_waiter' });
  const sitting = await db
    .select()
    .from(diningSessions)
    .where(eq(diningSessions.tenantId, s.tenant.id))
    .get();
  await billSitting(s.owner, sitting?.id ?? '');
  await env.MEDIA.put(`tenants/${s.tenant.id}/menu/one.png`, 'x');
  await env.MEDIA.put(`tenants/${s.tenant.id}/branding/two.png`, 'x');
  return { ...s, waiter };
}

const slugOf = async (id: string) =>
  (await db.select().from(tenants).where(eq(tenants.id, id)).get())?.slug ?? '';

describe('clearing a restaurant', () => {
  it('puts every table before the tables it refers to', () => {
    const order = tenantTables();
    const at = (t: SQLiteTable) => order.indexOf(t);
    for (const t of order) {
      for (const fk of getTableConfig(t).foreignKeys) {
        const parent = fk.reference().foreignTable;
        if (parent !== t && at(parent) >= 0) expect(at(t)).toBeLessThan(at(parent));
      }
    }
  });

  it('covers every table with a tenant_id in the live database', async () => {
    const { tables } = await rowsLeft('none');
    expect(
      tenantTables()
        .map((t) => getTableConfig(t).name)
        .sort(),
    ).toEqual(tables);
    expect(tables.length).toBeGreaterThan(45);
  });

  it('removes every row, photo and account of the restaurant and leaves others untouched', async () => {
    const admin = await superAdmin();
    const s = await busyRestaurant();
    const other = await busyRestaurant();
    // Someone who works at both, and a Super Admin on this team, keep their accounts.
    const both = await createUser();
    await addMember(s.tenant.id, both.id, 'waiter');
    await addMember(other.tenant.id, both.id, 'waiter');
    await addMember(s.tenant.id, admin.user.id, 'accountant');
    const before = await rowsLeft(other.tenant.id);
    expect(Object.keys((await rowsLeft(s.tenant.id)).counts).length).toBeGreaterThan(20);

    const slug = await slugOf(s.tenant.id);
    const url = `${P}/tenants/${s.tenant.id}`;
    expect((await admin.client.post(`${url}/suspend`, { reason: 'Leaving' })).status).toBe(200);
    const res = await admin.client.post(`${url}/clear`, { slug, reason: REASON });
    expect(res.status).toBe(200);
    expect(res.body?.data.tenant).toMatchObject({
      status: 'closed',
      memberCount: 0,
      branchCount: 0,
      members: [],
    });
    expect(res.body?.data.tenant.clearedAt).toBeGreaterThan(0);

    // Only the record of the clearing is left.
    expect((await rowsLeft(s.tenant.id)).counts).toEqual({ audit_logs: 1 });
    const [entry] = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.tenantId, s.tenant.id))
      .all();
    expect(entry).toMatchObject({
      action: 'tenant.cleared',
      actorUserId: admin.user.id,
      data: { slug, reason: REASON },
    });
    expect((await env.MEDIA.list({ prefix: `tenants/${s.tenant.id}/` })).objects).toEqual([]);

    // Accounts: the owner's and the waiter's are gone, with their sign-in history.
    const account = (id: string) => db.select().from(users).where(eq(users.id, id)).get();
    for (const id of [s.user.id, s.waiter.userId]) {
      expect(await account(id)).toBeUndefined();
      const signIns = await db
        .select()
        .from(auditLogs)
        .where(and(isNull(auditLogs.tenantId), eq(auditLogs.actorUserId, id)))
        .all();
      expect(signIns).toEqual([]);
    }
    expect(await account(both.id)).toBeDefined();
    expect(await account(admin.user.id)).toBeDefined();
    expect((await s.owner.get(`${T}/branches`)).status).toBe(401);

    // The other restaurant is as it was, and still works.
    expect(await rowsLeft(other.tenant.id)).toEqual(before);
    expect((await env.MEDIA.list({ prefix: `tenants/${other.tenant.id}/` })).objects).toHaveLength(
      2,
    );
    expect((await other.owner.get(`${T}/branches/${other.branchId}/floor`)).status).toBe(200);
  }, 20_000); // sweeps every table; slow when the whole suite runs at once

  it('is for Super Admins only', async () => {
    const s = await tenantWithMember();
    const res = await s.client.post(`${P}/tenants/${s.tenant.id}/clear`, {
      slug: s.tenant.slug,
      reason: REASON,
    });
    expect(res.status).toBe(403);
    expect((await rowsLeft(s.tenant.id)).counts.memberships).toBe(1);
  });

  it('refuses an active restaurant, the wrong address name and a missing reason', async () => {
    const { client } = await superAdmin();
    const s = await tenantWithMember();
    const url = `${P}/tenants/${s.tenant.id}`;
    const slug = s.tenant.slug;
    expect((await client.post(`${url}/clear`, { slug, reason: REASON })).status).toBe(409);
    await client.post(`${url}/suspend`, { reason: 'Leaving' });
    const wrong = await client.post(`${url}/clear`, { slug: `${slug}x`, reason: REASON });
    expect(wrong.status).toBe(422);
    expect((await client.post(`${url}/clear`, { slug, reason: '' })).status).toBe(422);
    expect(
      (await client.post(`${P}/tenants/${newId()}/clear`, { slug, reason: REASON })).status,
    ).toBe(404);
    expect((await rowsLeft(s.tenant.id)).counts.memberships).toBe(1);
    expect((await client.post(`${url}/reactivate`, {})).status).toBe(200);
  });

  it('cannot be undone, repeated or written to afterwards', async () => {
    const { client } = await superAdmin();
    const s = await tenantWithMember();
    const url = `${P}/tenants/${s.tenant.id}`;
    const body = { slug: s.tenant.slug, reason: REASON };
    await client.post(`${url}/suspend`, { reason: 'Leaving' });
    expect((await client.post(`${url}/clear`, body)).status).toBe(200);
    expect((await client.post(`${url}/clear`, body)).status).toBe(409);
    expect((await client.post(`${url}/reactivate`, {})).status).toBe(409);
    const plan = await client.put(`${url}/subscription`, {
      status: 'trialing',
      planCode: 'starter',
      trialEndsAt: Date.now() + 86_400_000,
    });
    expect(plan.status).toBe(409);
    expect((await rowsLeft(s.tenant.id)).counts).toEqual({ audit_logs: 1 });
  });

  it('carries on after an interruption without a second record', async () => {
    const { client } = await superAdmin();
    const s = await busyRestaurant();
    // As if the work stopped after closing the restaurant.
    await db.update(tenants).set({ status: 'closed' }).where(eq(tenants.id, s.tenant.id)).run();
    const res = await client.post(`${P}/tenants/${s.tenant.id}/clear`, {
      slug: await slugOf(s.tenant.id),
      reason: REASON,
    });
    expect(res.status).toBe(200);
    expect(res.body?.data.tenant.clearedAt).toBeGreaterThan(0);
    expect((await rowsLeft(s.tenant.id)).counts).toEqual({});
    expect(
      await db.select().from(memberships).where(eq(memberships.tenantId, s.tenant.id)).all(),
    ).toEqual([]);
  });

  it('keeps an account that another restaurant’s records still name', async () => {
    const { client } = await superAdmin();
    const s = await tenantWithMember();
    const other = await tenantWithMember();
    await db.insert(auditLogs).values({
      id: newId(),
      tenantId: other.tenant.id,
      actorUserId: s.user.id,
      action: 'branch.created',
      entityType: 'branch',
      entityId: newId(),
      data: {},
      createdAt: Date.now(),
    });
    await client.post(`${P}/tenants/${s.tenant.id}/suspend`, { reason: 'Leaving' });
    const res = await client.post(`${P}/tenants/${s.tenant.id}/clear`, {
      slug: s.tenant.slug,
      reason: REASON,
    });
    expect(res.status).toBe(200);
    expect(await db.select().from(users).where(eq(users.id, s.user.id)).get()).toBeDefined();
    expect((await rowsLeft(s.tenant.id)).counts).toEqual({ audit_logs: 1 });
  });
});
