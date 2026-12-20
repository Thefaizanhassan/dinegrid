import { env } from 'cloudflare:workers';
import {
  computeBill,
  type MembershipRole,
  type OrderDto,
  type SessionBillingDto,
} from '@dinegrid/shared';
import { expect } from 'vitest';
import { createDb } from '../../src/db/client';
import { membershipBranches } from '../../src/db/schema';
import { testClient, type TestClient } from './http';
import { addMember, signIn, tenantWithMember } from './tenants';
import { createUser } from './users';

/**
 * A restaurant ready to take phone orders, used by the order, counter and migration tests:
 * an outlet with two tables, a menu with sizes and add-ons, guests joining from the QR
 * code, and staff in a given role.
 */

const db = createDb(env.DB);
export const T = '/api/v1/tenant';
export const M = `${T}/menu`;
export const G = '/api/v1/guest';
let seq = 0;

export type Menu = {
  tikka: string;
  half: string;
  full: string;
  mild: string;
  hot: string;
  cheese: string;
  butter: string;
  lassi: string;
  lassiRegular: string;
  spiceGroup: string;
};

export async function outlet(client: TestClient) {
  seq++;
  const res = await client.post(`${T}/branches`, {
    name: `Outlet ${seq}`,
    code: `ORD-${seq}`,
    addressLine1: 'MG Road',
    city: 'Bengaluru',
    stateCode: '29',
    postalCode: '560001',
  });
  const branchId = res.body?.data.branch.id as string;
  const floor = await client.post(`${T}/branches/${branchId}/floors`, { name: 'Main' });
  const floorId = floor.body?.data.floor.id as string;
  const tokens: string[] = [];
  for (const code of ['T1', 'T2']) {
    const t = await client.post(`${T}/branches/${branchId}/tables`, { floorId, code, seats: 4 });
    tokens.push(t.body?.data.table.qr.token as string);
  }
  return { branchId, tokens: tokens as [string, string] };
}

export async function addMenu(client: TestClient): Promise<Menu> {
  const category = await client.post(`${M}/categories`, { name: 'Mains' });
  const categoryId = category.body?.data.category.id as string;
  const spice = await client.post(`${M}/addon-groups`, {
    name: 'Spice level',
    minSelect: 1,
    maxSelect: 1,
    options: [
      { name: 'Mild', priceMinor: 0, foodType: 'veg' },
      { name: 'Hot', priceMinor: 0, foodType: 'veg' },
    ],
  });
  const extras = await client.post(`${M}/addon-groups`, {
    name: 'Extras',
    minSelect: 0,
    maxSelect: 2,
    options: [
      { name: 'Cheese', priceMinor: 3000, foodType: 'veg' },
      { name: 'Butter', priceMinor: 1500, foodType: 'veg' },
    ],
  });
  const tikka = await client.post(`${M}/items`, {
    categoryId,
    name: 'Paneer Tikka',
    foodType: 'veg',
    variants: [
      { name: 'Half', priceMinor: 18000 },
      { name: 'Full', priceMinor: 32000 },
    ],
    addonGroupIds: [spice.body?.data.addonGroup.id, extras.body?.data.addonGroup.id],
  });
  const lassi = await client.post(`${M}/items`, {
    categoryId,
    name: 'Lassi',
    foodType: 'veg',
    taxRateBps: 1800,
    variants: [{ name: 'Regular', priceMinor: 9900 }],
  });
  expect(tikka.status).toBe(201);
  expect(lassi.status).toBe(201);
  const t = tikka.body?.data.item;
  const spiceOptions = spice.body?.data.addonGroup.options;
  const extraOptions = extras.body?.data.addonGroup.options;
  return {
    tikka: t.id,
    half: t.variants[0].id,
    full: t.variants[1].id,
    mild: spiceOptions[0].id,
    hot: spiceOptions[1].id,
    cheese: extraOptions[0].id,
    butter: extraOptions[1].id,
    lassi: lassi.body?.data.item.id,
    lassiRegular: lassi.body?.data.item.variants[0].id,
    spiceGroup: spice.body?.data.addonGroup.id,
  };
}

/** A restaurant with one outlet, two tables and a menu; the owner signed in. */
export async function setup() {
  const owner = await tenantWithMember({ tenant: { name: 'Spice Route' } });
  const { branchId, tokens } = await outlet(owner.client);
  const menu = await addMenu(owner.client);
  return { ...owner, owner: owner.client, branchId, tokens, menu };
}

export async function guest(token: string, name?: string) {
  const phone = testClient();
  const res = await phone.post(`${G}/session`, { qrToken: token, displayName: name ?? null });
  expect(res.status).toBe(200);
  return phone;
}

/** Full tikka, hot, with cheese, ×2 (₹700 + 5 %) and a lassi (₹99 + 5 %). */
export function sampleOrder(m: Menu) {
  return {
    lines: [
      {
        itemId: m.tikka,
        variantId: m.full,
        quantity: 2,
        addonOptionIds: [m.hot, m.cheese],
        note: 'Less oil',
      },
      { itemId: m.lassi, variantId: m.lassiRegular, quantity: 1 },
    ],
    note: null,
    // The lassi is set to 18 % in the menu, but every dish is priced at the restaurant's 5 % (D-186).
    expectedTotalMinor: 73_500 + 10_395,
  };
}

export const key = () => crypto.randomUUID();

export function place(phone: TestClient, body: unknown, idempotencyKey: string | null = key()) {
  return phone.request(
    'POST',
    `${G}/orders`,
    body,
    idempotencyKey === null ? {} : { 'idempotency-key': idempotencyKey },
  );
}

export async function staff(
  tenantId: string,
  role: MembershipRole,
  branchIds: string[] | 'all' = 'all',
) {
  const user = await createUser();
  const m = await addMember(tenantId, user.id, { role, allBranches: branchIds === 'all' });
  for (const branchId of branchIds === 'all' ? [] : branchIds) {
    await db
      .insert(membershipBranches)
      .values({ membershipId: m.id, branchId, tenantId, createdAt: Date.now() });
  }
  return { userId: user.id, membershipId: m.id, client: await signIn(user.email, user.password) };
}

/**
 * Bills everything a sitting has, as the Bills screen would (D-226): waiting orders are
 * confirmed first, then one bill is issued for every unbilled line. No-op when nothing is due.
 */
export async function billSitting(client: TestClient, sessionId: string) {
  const sitting = (await client.get(`${T}/dining-sessions/${sessionId}`)).body?.data.session;
  const waiting = await client.get(`${T}/branches/${sitting?.branchId}/orders?status=placed`);
  for (const o of (waiting.body?.data.orders ?? []) as OrderDto[]) {
    if (o.diningSessionId === sessionId) await client.post(`${T}/orders/${o.id}/confirm`);
  }
  const view = (await client.get(`${T}/dining-sessions/${sessionId}/billing`)).body?.data as
    SessionBillingDto | undefined;
  const lines = view?.draft?.lines ?? [];
  if (!view || lines.length === 0) return;
  const totals = computeBill({ lines, discount: null, serviceChargeBps: view.serviceChargeBps });
  const res = await client.request(
    'POST',
    `${T}/dining-sessions/${sessionId}/bills`,
    {
      discount: null,
      serviceChargeRemoved: false,
      expectedLineCount: lines.length,
      expectedTotalMinor: totals.totalMinor,
    },
    { 'idempotency-key': key() },
  );
  if (res.status !== 201 && res.status !== 200) throw new Error(`bill not issued: ${res.status}`);
}
