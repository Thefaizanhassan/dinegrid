import { env } from 'cloudflare:workers';
import {
  computeBill,
  type BillDto,
  type PlatformTenantDetailDto,
  type SessionBillingDto,
} from '@dinegrid/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import { describe, expect, it } from 'vitest';
import { testClient, type TestClient } from '../../../test/helpers/http';
import {
  G,
  guest,
  key,
  outlet,
  place,
  sampleOrder,
  setup,
  staff,
  T,
} from '../../../test/helpers/orders';
import { addMember, signIn, tenantWithMember } from '../../../test/helpers/tenants';
import { createUser } from '../../../test/helpers/users';
import { createDb } from '../../db/client';
import {
  auditLogs,
  branches,
  coupons,
  customers,
  invitations,
  loyaltyEntries,
  memberships,
  orders,
  staffShifts,
  tenants,
  users,
} from '../../db/schema';
import { newId } from '../../lib/id';
import { deleteTenant } from './clear';
import { deleteOutlet, outletTables } from './delete-outlet';

/** Deleting a restaurant (D-250) and one outlet (D-251) for good. */

const db = createDb(env.DB);
const P = '/api/v1/platform';
const REASON = 'The owner asked for it in writing';

async function superAdmin() {
  const user = await createUser({ platformRole: 'super_admin' });
  return { user, client: await signIn(user.email, user.password) };
}

// --- The whole database, as rows ----------------------------------------------------------

type Row = { table: string; key: string; cells: Record<string, unknown> };

const tableNames = async () =>
  (
    await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table'
       AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'`,
    ).all<{ name: string }>()
  ).results.map((r) => r.name);

/** Every row of every table of the live database, whether the code knows the table or not. */
async function everything(): Promise<Map<string, Row>> {
  const rows = new Map<string, Row>();
  for (const table of await tableNames()) {
    const { results } = await env.DB.prepare(`SELECT rowid AS _row, * FROM "${table}"`).all();
    for (const { _row, ...cells } of results) {
      const key = `${table}:${String(_row)}`;
      rows.set(key, { table, key, cells });
    }
  }
  return rows;
}

/** Session times move with every request, and counters expire by themselves. */
const settled = (r: Row) => !['auth_sessions', 'rate_limits', 'batch_assertions'].includes(r.table);
const text = (r: Row) => JSON.stringify(r.cells);

/** No row refers to a row that is gone, by foreign key or by naming its id anywhere. */
async function noOrphans(
  before: Map<string, Row>,
  after: Map<string, Row>,
  history: string[] = [],
) {
  expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
  const gone = [...before.values()]
    .filter((r) => !after.has(r.key) && typeof r.cells.id === 'string')
    .map((r) => String(r.cells.id));
  expect(gone.length).toBeGreaterThan(0);
  const ids = new Set(gone);
  const naming = [...after.values()].filter(
    (r) =>
      settled(r) &&
      // The record of the deletion itself names what was deleted.
      !['tenant.deleted', 'branch.deleted'].includes(String(r.cells.action)) &&
      (text(r).match(/[0-9a-f]{8}-[0-9a-f-]{27}/g) ?? []).some((id) => ids.has(id)),
  );
  // `history`: entries of the append-only log about something that stays.
  expect(naming.map((r) => `${r.table} ${String(r.cells.action ?? text(r))}`)).toEqual(
    history.map((action) => `audit_logs ${action}`),
  );
}

const count = async (table: string, where: string, value: string) =>
  (
    await env.DB.prepare(`SELECT count(*) AS n FROM "${table}" WHERE ${where} = ?`)
      .bind(value)
      .first<{ n: number }>()
  )?.n ?? 0;

/** Tables of the live database with rows of this tenant or outlet, and how many. */
async function rowsOf(column: 'tenant_id' | 'branch_id', id: string) {
  const { results } = await env.DB.prepare(
    `SELECT m.name AS name FROM sqlite_master m JOIN pragma_table_info(m.name) c
     WHERE m.type = 'table' AND c.name = ?`,
  )
    .bind(column)
    .all<{ name: string }>();
  const counts: Record<string, number> = {};
  for (const { name } of results) {
    const n = await count(name, column, id);
    if (n > 0) counts[name] = n;
  }
  return counts;
}

// --- A restaurant with two outlets that have both traded ----------------------------------

const ok = async (sent: ReturnType<TestClient['post']>) => {
  const res = await sent;
  expect([200, 201], JSON.stringify(res.body)).toContain(res.status);
  return res.body?.data;
};
const once = (c: TestClient, path: string, body: unknown) =>
  ok(c.request('POST', path, body, { 'idempotency-key': key() }));

let phones = 0;

type Shop = Awaited<ReturnType<typeof setup>>;

async function sharedThings(s: Shop) {
  const { owner } = s;
  await ok(
    owner.put(`${T}/loyalty-settings`, {
      version: null,
      enabled: true,
      pointsPer100: 10,
      pointValueMinor: 100,
      minRedeemPoints: 20,
      maxRedeemBps: 5_000,
      tiers: [{ name: 'Gold', fromSpendMinor: 50_000, earnPercent: 200 }],
    }),
  );
  await ok(
    owner.put(`${T}/review-settings`, {
      version: null,
      enabled: true,
      googleReviewUrl: 'https://g.page/r/spice-route/review',
      instagramUrl: null,
      links: [],
    }),
  );
  const phone = `97${String(++phones).padStart(8, '0')}`;
  const customer = (await ok(owner.post(`${T}/customers`, { phone, name: 'Asha' }))).customer;
  const rice = (
    await ok(owner.post(`${T}/ingredients`, { name: 'Rice', unit: 'g', costPer1000Minor: 6_000 }))
  ).ingredient;
  const supplier = (
    await ok(owner.post(`${T}/suppliers`, { name: 'Dairy', phone: null, note: null }))
  ).supplier;
  return {
    customerId: customer.id as string,
    rice: rice.id as string,
    supplier: supplier.id as string,
  };
}
type Shared = Awaited<ReturnType<typeof sharedThings>>;

const COUPON = {
  description: 'Ten percent off your items',
  kind: 'percent',
  percentBps: 1_000,
  amountMinor: null,
  maxDiscountMinor: null,
  minSubtotalMinor: 0,
  startsAt: null,
  endsAt: null,
  totalLimit: null,
  perCustomerLimit: null,
  showToGuests: true,
};
const coupon = async (s: Shop, code: string, branchIds: string[] | null) =>
  (await ok(s.owner.post(`${T}/coupons`, { ...COUPON, code, branchIds }))).coupon.id as string;

/** One busy day at an outlet: something in as many of its tables as the API can fill. */
async function trade(s: Shop, shared: Shared, at: { branchId: string; tokens: string[] }) {
  const { owner, menu } = s;
  const B = `${T}/branches/${at.branchId}`;
  await ok(owner.post(`${B}/stations`, { name: 'Tandoor' }));
  await ok(owner.post(`${B}/stock/${shared.rice}/opening`, { quantity: 5_000 }));
  const waiter = await staff(s.tenant.id, 'waiter', [at.branchId]);
  await ok(owner.put(`${B}/duty`, { membershipId: waiter.membershipId, onDuty: true }));
  const tables = (await owner.get(`${B}/tables`)).body?.data.tables as { id: string }[];
  await ok(
    owner.put(`${T}/tables/${tables[0]?.id}/assignment`, {
      waiterMembershipId: waiter.membershipId,
    }),
  );
  await ok(
    owner.post(`${T}/running-costs`, {
      branchId: at.branchId,
      category: 'rent',
      name: 'Shop rent',
      amountMinor: 100_00,
      fromMonth: '2026-01',
      toMonth: null,
    }),
  );
  const purchase = (
    await ok(
      owner.post(`${B}/purchase-orders`, {
        supplierId: shared.supplier,
        note: null,
        lines: [{ ingredientId: shared.rice, quantity: 1_000, costPer1000Minor: 6_000 }],
      }),
    )
  ).order;
  await ok(owner.post(`${T}/purchase-orders/${purchase.id}/send`, {}));
  await ok(
    owner.post(`${T}/purchase-orders/${purchase.id}/receipts`, {
      requestId: key(),
      lines: [{ ingredientId: shared.rice, quantity: 500, costPer1000Minor: 6_000 }],
    }),
  );

  // A guest orders and calls the waiter; the table is billed to Asha with a coupon.
  const phone = await guest(at.tokens[0] ?? '', 'Ravi');
  const placed = (await ok(place(phone, sampleOrder(menu)))).order;
  await ok(phone.post(`${G}/assistance`, { kind: 'call_waiter' }));
  await ok(owner.post(`${T}/orders/${placed.id}/confirm`, {}));
  const order = await db.select().from(orders).where(eq(orders.id, placed.id)).get();
  const sitting = `${T}/dining-sessions/${order?.diningSessionId}`;
  const lines = ((await owner.get(`${sitting}/billing`)).body?.data as SessionBillingDto).draft
    ?.lines;
  const totals = computeBill({
    lines: lines ?? [],
    discount: { kind: 'percent', bps: 1_000 },
    serviceChargeBps: 0,
  });
  const bill = (
    await once(owner, `${sitting}/bills`, {
      discount: null,
      serviceChargeRemoved: false,
      expectedLineCount: lines?.length,
      expectedTotalMinor: totals.totalMinor,
      customerId: shared.customerId,
      couponCode: 'EVERYWHERE',
      redeemPoints: 0,
    })
  ).bill as BillDto;
  const paid = (
    await once(owner, `${T}/bills/${bill.id}/payments`, {
      method: 'cash',
      amountMinor: bill.dueMinor,
      tenderedMinor: bill.dueMinor,
      payerLabel: null,
      expectedDueMinor: bill.dueMinor,
    })
  ).bill as BillDto;
  await ok(phone.post(`${G}/feedback`, { rating: 5, message: 'Lovely' }));
  await ok(
    owner.post(`${T}/bills/${bill.id}/refunds`, {
      paymentId: paid.payments[0]?.id,
      amountMinor: 1_000,
      reason: 'Guest left early',
      expectedRefundableMinor: bill.dueMinor,
    }),
  );
  return { waiter, phone, orderId: placed.id as string, billId: bill.id };
}

async function restaurant() {
  const s = await setup();
  const second = await outlet(s.owner);
  const shared = await sharedThings(s);
  await coupon(s, 'EVERYWHERE', null);
  const a = { branchId: s.branchId, tokens: s.tokens, ...(await trade(s, shared, s)) };
  const b = { ...second, ...(await trade(s, shared, second)) };
  await env.MEDIA.put(`tenants/${s.tenant.id}/menu/one.png`, 'x');
  return { ...s, shared, a, b };
}

const branchOf = async (id: string) =>
  (await db.select().from(branches).where(eq(branches.id, id)).get()) ?? { code: '', name: '' };

// ------------------------------------------------------------------------------------------

describe('deleting a restaurant', () => {
  it('removes the account and everything it had, and nothing of anyone else', async () => {
    const admin = await superAdmin();
    const s = await restaurant();
    const other = await restaurant();
    const both = await createUser();
    await addMember(s.tenant.id, both.id, 'waiter');
    await addMember(other.tenant.id, both.id, 'waiter');
    expect(Object.keys(await rowsOf('tenant_id', s.tenant.id)).length).toBeGreaterThan(35);
    const before = await everything();

    // An active restaurant: no other step is needed first.
    const url = `${P}/tenants/${s.tenant.id}`;
    const { slug, name } = s.tenant;
    const res = await admin.client.post(`${url}/delete`, { slug, reason: REASON });
    expect(res.body?.data).toEqual({ deleted: true });

    const after = await everything();
    expect(await rowsOf('tenant_id', s.tenant.id)).toEqual({});
    expect(
      await db.select().from(tenants).where(eq(tenants.id, s.tenant.id)).get(),
    ).toBeUndefined();
    expect((await env.MEDIA.list({ prefix: `tenants/${s.tenant.id}/` })).objects).toEqual([]);
    const account = (id: string) => db.select().from(users).where(eq(users.id, id)).get();
    for (const id of [s.user.id, s.a.waiter.userId, s.b.waiter.userId]) {
      expect(await account(id)).toBeUndefined();
    }
    expect(await account(both.id)).toBeDefined();
    await noOrphans(before, after);

    // Every row that went was this restaurant's or one of its people's.
    const people = new Set([s.user.id, s.a.waiter.userId, s.b.waiter.userId]);
    for (const r of before.values()) {
      const c = r.cells;
      const theirs =
        c.tenant_id === s.tenant.id ||
        c.id === s.tenant.id ||
        [c.id, c.user_id, c.actor_user_id, c.entity_id].some((v) => people.has(String(v)));
      if (!settled(r) || theirs) continue;
      expect(after.get(r.key)?.cells, `${r.table} changed`).toEqual(c);
    }

    // The platform keeps one record, and the address name is free again.
    const log = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, s.tenant.id), isNull(auditLogs.tenantId)))
      .all();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      action: 'tenant.deleted',
      actorUserId: admin.user.id,
      data: { slug, name, reason: REASON },
    });
    expect((await admin.client.get(url)).status).toBe(404);
    const list = await admin.client.get(`${P}/tenants?q=${slug}`);
    expect(list.body?.data.tenants).toEqual([]);
    expect((await s.owner.get(`${T}/branches`)).status).toBe(401);
    expect((await s.a.phone.get(`${G}/menu`)).status).not.toBe(200);
    expect((await admin.client.post(`${url}/delete`, { slug, reason: REASON })).status).toBe(404);
    expect((await other.owner.get(`${T}/branches/${other.branchId}/floor`)).status).toBe(200);
  }, 60_000);

  it('is for Super Admins only and needs the right address name and a reason', async () => {
    const { client } = await superAdmin();
    const s = await tenantWithMember();
    const { slug } = s.tenant;
    const url = `${P}/tenants/${s.tenant.id}/delete`;
    expect((await s.client.post(url, { slug, reason: REASON })).status).toBe(403);
    expect((await client.post(url, { slug: `${slug}x`, reason: REASON })).status).toBe(422);
    expect((await client.post(url, { slug, reason: '' })).status).toBe(422);
    expect(
      (await client.post(`${P}/tenants/${newId()}/delete`, { slug, reason: REASON })).status,
    ).toBe(404);
    const left = await db.select().from(tenants).where(eq(tenants.id, s.tenant.id)).get();
    expect(left?.status).toBe('active');
  });

  it('also deletes one cleared earlier, or whose deletion stopped half-way', async () => {
    const { client } = await superAdmin();
    const cleared = await tenantWithMember();
    const url = `${P}/tenants/${cleared.tenant.id}`;
    const body = { slug: cleared.tenant.slug, reason: REASON };
    await ok(client.post(`${url}/suspend`, { reason: 'Leaving' }));
    await ok(client.post(`${url}/clear`, body));
    expect((await ok(client.post(`${url}/delete`, body))).deleted).toBe(true);

    const half = await setup();
    const actor = { userId: null, ip: null, requestId: null };
    const stopped = await deleteTenant(
      db,
      env.MEDIA,
      half.tenant.id,
      { slug: half.tenant.slug, reason: REASON },
      actor,
      Date.now(),
      5,
    );
    expect(stopped).toBe(false);
    // Closed at once, so nobody works in what is left of it.
    expect(
      (await db.select().from(tenants).where(eq(tenants.id, half.tenant.id)).get())?.status,
    ).toBe('closed');
    expect((await half.owner.get(`${T}/branches`)).status).not.toBe(200);
    const again = await client.post(`${P}/tenants/${half.tenant.id}/delete`, {
      slug: half.tenant.slug,
      reason: REASON,
    });
    expect(again.body?.data).toEqual({ deleted: true });
    for (const t of [cleared, half]) {
      expect(await rowsOf('tenant_id', t.tenant.id)).toEqual({});
      expect(
        await db.select().from(auditLogs).where(eq(auditLogs.entityId, t.tenant.id)).all(),
      ).toHaveLength(1);
    }
  });

  it('leaves one record when two admins delete it at once', async () => {
    const { client } = await superAdmin();
    const s = await tenantWithMember();
    const body = { slug: s.tenant.slug, reason: REASON };
    const url = `${P}/tenants/${s.tenant.id}/delete`;
    const all = await Promise.all([client.post(url, body), client.post(url, body)]);
    expect(all.some((r) => r.status === 200)).toBe(true);
    expect(all.every((r) => [200, 404, 409].includes(r.status))).toBe(true);
    expect(
      await db.select().from(auditLogs).where(eq(auditLogs.entityId, s.tenant.id)).all(),
    ).toHaveLength(1);
  });
});

describe('deleting an outlet', () => {
  it('knows every table that hangs on an outlet in the live database', async () => {
    const parents = new Map<string, string[]>();
    const known = new Set(['branches']);
    for (const table of await tableNames()) {
      const { results: columns } = await env.DB.prepare(`PRAGMA table_info("${table}")`).all();
      if (columns.some((c) => c.name === 'branch_id')) known.add(table);
      const { results: keys } = await env.DB.prepare(`PRAGMA foreign_key_list("${table}")`).all();
      parents.set(table, [...new Set(keys.map((k) => String(k.table)))]);
    }
    for (let size = 0; size < known.size;) {
      size = known.size;
      for (const [table, to] of parents) if (to.some((p) => known.has(p))) known.add(table);
    }
    expect(
      outletTables()
        .map((t) => getTableConfig(t).name)
        .sort(),
    ).toEqual([...known].sort());
    // What the restaurant shares is not among them.
    for (const kept of ['customers', 'menu_items', 'memberships', 'coupons', 'ingredients']) {
      expect(known.has(kept)).toBe(false);
    }
  });

  it('removes everything of that outlet and keeps the restaurant and its other outlet', async () => {
    const admin = await superAdmin();
    const s = await restaurant();
    const { a, b } = s;
    // Named by lists: coupons and invitations for both outlets, or only the one that goes.
    const forBoth = await coupon(s, 'BOTH', [a.branchId, b.branchId]);
    const onlyB = await coupon(s, 'ONLYB', [b.branchId]);
    const invite = async (branchIds: string[]) =>
      (
        await ok(
          s.owner.post(`${T}/members/invitations`, {
            name: 'New waiter',
            phone: `96${String(++phones).padStart(8, '0')}`,
            role: 'waiter',
            allBranches: false,
            branchIds,
          }),
        )
      ).invitation.id as string;
    const invitedBoth = await invite([a.branchId, b.branchId]);
    const invitedB = await invite([b.branchId]);
    const roaming = await staff(s.tenant.id, 'waiter', [a.branchId, b.branchId]);
    // Once worked at A, now only at B: A's attendance still names them.
    const moved = await staff(s.tenant.id, 'waiter', [b.branchId]);
    await db.insert(staffShifts).values({
      id: newId(),
      tenantId: s.tenant.id,
      branchId: a.branchId,
      membershipId: moved.membershipId,
      startedAt: Date.now() - 7_200_000,
      endedAt: Date.now() - 3_600_000,
      viaDuty: false,
    });
    // A platform connected at B only.
    const { client } = admin;
    const provider = { enabled: true, note: null };
    await ok(client.put(`${P}/integration-providers/zomato`, provider));
    await ok(
      s.owner.post(`${T}/integrations`, {
        branchId: b.branchId,
        provider: 'zomato',
        externalStoreId: 'ZM-STORE-9',
        partnerName: 'Test Partner',
        note: null,
      }),
    );

    const customer = () =>
      db.select().from(customers).where(eq(customers.id, s.shared.customerId)).get();
    const points = (await customer())?.points;
    expect(points).toBeGreaterThan(0);
    const other = await tenantWithMember();
    const outletA = await rowsOf('branch_id', a.branchId);
    expect(Object.keys(await rowsOf('branch_id', b.branchId)).length).toBeGreaterThan(20);
    const before = await everything();

    const target = await branchOf(b.branchId);
    const url = `${P}/tenants/${s.tenant.id}/branches/${b.branchId}/delete`;
    const res = await admin.client.post(url, { code: target.code, reason: REASON });
    expect(res.body, JSON.stringify(res.body)).toMatchObject({ data: { deleted: true } });

    const after = await everything();
    expect(await rowsOf('branch_id', b.branchId)).toEqual({});
    expect(
      await db.select().from(branches).where(eq(branches.id, b.branchId)).get(),
    ).toBeUndefined();
    // The invitation to both outlets is A's history too; the console shows "Removed".
    await noOrphans(before, after, ['member.invited']);

    // The other outlet has exactly the rows it had, and the other restaurant too.
    expect(await rowsOf('branch_id', a.branchId)).toEqual(outletA);
    for (const r of before.values()) {
      const ofA = r.cells.branch_id === a.branchId || r.cells.id === a.branchId;
      const ofOther = r.cells.tenant_id === other.tenant.id || r.cells.id === other.tenant.id;
      if (settled(r) && (ofA || ofOther)) {
        expect(after.get(r.key)?.cells, `${r.table} changed`).toEqual(r.cells);
      }
    }
    // A's order, bill and payment are whole, children included.
    for (const [table, column, id] of [
      ['order_items', 'order_id', a.orderId],
      ['bill_lines', 'bill_id', a.billId],
      ['payments', 'bill_id', a.billId],
      ['coupon_redemptions', 'bill_id', a.billId],
      ['bill_customers', 'bill_id', a.billId],
    ] as const) {
      expect(await count(table, column, id), table).toBeGreaterThan(0);
    }

    // Shared by the restaurant: untouched, menu to billing settings.
    for (const table of [
      'tenants',
      'subscriptions',
      'menu_items',
      'menu_item_variants',
      'menu_categories',
      'addon_options',
      'ingredients',
      'suppliers',
      'loyalty_settings',
      'customers',
    ]) {
      for (const r of before.values()) {
        if (r.table === table) expect(after.get(r.key)?.cells, table).toEqual(r.cells);
      }
    }

    // Asha keeps her points; her history says where they came from.
    expect((await customer())?.points).toBe(points);
    const ledger = await db
      .select()
      .from(loyaltyEntries)
      .where(eq(loyaltyEntries.customerId, s.shared.customerId))
      .all();
    expect(ledger.reduce((sum, e) => sum + e.points, 0)).toBe(points);
    expect(ledger.some((e) => e.reason === 'From an outlet that was deleted')).toBe(true);
    expect(ledger.some((e) => e.billId === a.billId)).toBe(true);

    // Lists of outlets.
    const couponAfter = (id: string) => db.select().from(coupons).where(eq(coupons.id, id)).get();
    expect((await couponAfter(forBoth))?.branchIds).toEqual([a.branchId]);
    expect(await couponAfter(onlyB)).toBeUndefined();
    const invitationAfter = (id: string) =>
      db.select().from(invitations).where(eq(invitations.id, id)).get();
    expect((await invitationAfter(invitedBoth))?.branchIds).toEqual([a.branchId]);
    expect(await invitationAfter(invitedB)).toBeUndefined();

    // Staff: only at B → gone with their account; with records at A → kept, disabled.
    const member = (id: string) =>
      db.select().from(memberships).where(eq(memberships.id, id)).get();
    expect(await member(b.waiter.membershipId)).toBeUndefined();
    expect(
      await db.select().from(users).where(eq(users.id, b.waiter.userId)).get(),
    ).toBeUndefined();
    expect((await member(moved.membershipId))?.status).toBe('disabled');
    for (const m of [a.waiter, roaming]) {
      expect((await member(m.membershipId))?.status).toBe('active');
      expect((await m.client.get(`${T}/branches/${a.branchId}/floor`)).status).toBe(200);
    }

    // The restaurant works on: the owner sees one outlet, and A takes an order.
    const mine = (await s.owner.get(`${T}/branches`)).body?.data.branches as { id: string }[];
    expect(mine.map((x) => x.id)).toEqual([a.branchId]);
    expect((await s.owner.get(`${T}/branches/${b.branchId}/floor`)).status).toBe(404);
    const phone = await guest(a.tokens[1] ?? '', 'Meera');
    expect((await place(phone, sampleOrder(s.menu))).status).toBe(201);
    expect((await b.phone.get(`${G}/menu`)).status).not.toBe(200);

    // One record, in the restaurant's own log.
    const log = await db.select().from(auditLogs).where(eq(auditLogs.entityId, b.branchId)).all();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      tenantId: s.tenant.id,
      action: 'branch.deleted',
      actorUserId: admin.user.id,
      data: { name: target.name, code: target.code, reason: REASON },
    });
    const detail = (await admin.client.get(`${P}/tenants/${s.tenant.id}`)).body?.data
      .tenant as PlatformTenantDetailDto;
    expect(detail.outlets.map((x) => x.id)).toEqual([a.branchId]);
    expect((await admin.client.post(url, { code: target.code, reason: REASON })).status).toBe(404);
  }, 60_000);

  it('is for Super Admins only, needs the right code, and the outlet of that restaurant', async () => {
    const { client } = await superAdmin();
    const s = await setup();
    const other = await setup();
    const { code } = await branchOf(s.branchId);
    const of = (tenantId: string, branchId: string) =>
      `${P}/tenants/${tenantId}/branches/${branchId}/delete`;
    const url = of(s.tenant.id, s.branchId);
    const body = { code, reason: REASON };
    expect((await s.owner.post(url, body)).status).toBe(403);
    expect((await client.post(url, { code: `${code}X`, reason: REASON })).status).toBe(422);
    expect((await client.post(url, { code, reason: '' })).status).toBe(422);
    expect((await client.post(of(other.tenant.id, s.branchId), body)).status).toBe(404);
    expect((await client.post(of(s.tenant.id, newId()), body)).status).toBe(404);
    expect((await client.post(of('x', 'y'), body)).status).toBe(404);
    expect(await branchOf(s.branchId)).toMatchObject({ status: 'active', deletionStartedAt: null });
  });

  it('cannot be restored half-way, and carries on without a second record', async () => {
    const { client } = await superAdmin();
    const s = await restaurant();
    const target = await branchOf(s.b.branchId);
    const url = `${P}/tenants/${s.tenant.id}`;
    const body = { code: target.code, reason: REASON };
    const actor = { userId: null, ip: null, requestId: null };
    const now = Date.now();
    expect(await deleteOutlet(db, s.tenant.id, s.b.branchId, body, actor, now, 30)).toBe(false);
    const left = Object.keys(await rowsOf('branch_id', s.b.branchId)).length;
    expect(left).toBeGreaterThan(5);
    const [first] = s.b.tokens;
    expect((await testClient().post(`${G}/session`, { qrToken: first })).status).toBe(404);
    expect((await s.owner.post(`${T}/branches/${s.b.branchId}/restore`, {})).status).toBe(409);
    const detail = (await client.get(url)).body?.data.tenant as PlatformTenantDetailDto;
    expect(detail.outlets.find((o) => o.id === s.b.branchId)?.deleting).toBe(true);

    const res = await client.post(`${url}/branches/${s.b.branchId}/delete`, body);
    expect(res.body?.data).toEqual({ deleted: true });
    expect(await rowsOf('branch_id', s.b.branchId)).toEqual({});
    expect(
      await db.select().from(auditLogs).where(eq(auditLogs.entityId, s.b.branchId)).all(),
    ).toHaveLength(1);
  }, 30_000);

  it('deletes more rows than one statement takes', async () => {
    const { client } = await superAdmin();
    const s = await setup();
    // 2,500 entries about the outlet, past two chunks of 1,000.
    await env.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2500)
       INSERT INTO audit_logs (id, tenant_id, actor_user_id, action, entity_type, entity_id, data, created_at)
       SELECT '00000000-0000-7000-8000-' || printf('%012d', i), ?1, NULL, 'staff.duty_changed',
         'membership', ?1, json_object('branchId', ?2), 1 FROM n`,
    )
      .bind(s.tenant.id, s.branchId)
      .run();
    const { code } = await branchOf(s.branchId);
    const res = await client.post(`${P}/tenants/${s.tenant.id}/branches/${s.branchId}/delete`, {
      code,
      reason: REASON,
    });
    expect(res.body?.data).toEqual({ deleted: true });
    expect(
      await count('audit_logs', "action = 'staff.duty_changed' AND tenant_id", s.tenant.id),
    ).toBe(0);
  });

  it('deletes the only outlet and leaves the restaurant ready for a new one', async () => {
    const { client } = await superAdmin();
    const s = await setup();
    const { code } = await branchOf(s.branchId);
    const res = await client.post(`${P}/tenants/${s.tenant.id}/branches/${s.branchId}/delete`, {
      code: code.toLowerCase(),
      reason: REASON,
    });
    expect(res.body?.data).toEqual({ deleted: true });
    expect((await s.owner.get(`${T}/branches`)).body?.data.branches).toEqual([]);
    const next = await outlet(s.owner);
    const phone = await guest(next.tokens[0] ?? '');
    expect((await place(phone, sampleOrder(s.menu))).status).toBe(201);
  });
});
