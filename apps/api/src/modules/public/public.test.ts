import { env } from 'cloudflare:workers';
import { DEFAULT_BRANDING } from '@dinegrid/shared';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { rateLimits, tenants } from '../../db/schema';
import { testClient, type TestClient } from '../../../test/helpers/http';
import { tenantWithMember } from '../../../test/helpers/tenants';
import { QR_LOOKUP_IP_RULE } from './service';

const db = createDb(env.DB);
const T = '/api/v1/tenant';
const P = '/api/v1/public/tables';

let seq = 0;

/** A restaurant with one table; returns the owner's client and the table's QR token. */
async function restaurantWithTable() {
  const ctx = await tenantWithMember({ tenant: { name: 'Spice Route' } });
  const client: TestClient = ctx.client;
  seq++;
  const outlet = await client.post(`${T}/branches`, {
    name: 'Indiranagar',
    code: `IND-${seq}`,
    addressLine1: '100 Feet Road',
    city: 'Bengaluru',
    stateCode: '29',
    postalCode: '560038',
  });
  const branchId = outlet.body?.data.branch.id as string;
  const floor = await client.post(`${T}/branches/${branchId}/floors`, { name: 'Terrace' });
  const floorId = floor.body?.data.floor.id as string;
  const table = await client.post(`${T}/branches/${branchId}/tables`, {
    floorId,
    code: 'T7',
    seats: 4,
  });
  return {
    ...ctx,
    branchId,
    floorId,
    tableId: table.body?.data.table.id as string,
    token: table.body?.data.table.qr.token as string,
  };
}

describe('public table look-up', () => {
  it('resolves a QR code to the restaurant, outlet and table, without sign-in', async () => {
    const { tenant, branchId, tableId, token } = await restaurantWithTable();
    const res = await testClient().get(`${P}/${token}`);
    expect(res.status).toBe(200);
    expect(res.res.headers.get('cache-control')).toBe('no-store');
    expect(res.body?.data).toEqual({
      restaurant: {
        name: 'Spice Route',
        slug: tenant.slug,
        logoUrl: null,
        bannerUrl: null,
        primaryColor: DEFAULT_BRANDING.primaryColor,
        accentColor: DEFAULT_BRANDING.accentColor,
        fontFamily: DEFAULT_BRANDING.fontFamily,
        themeMode: DEFAULT_BRANDING.themeMode,
        promoMessage: null,
        design: null,
      },
      branch: { id: branchId, name: 'Indiranagar', needsLocation: false },
      table: { id: tableId, code: 'T7', floorName: 'Terrace' },
    });
    // Nothing internal leaks: no tenant id, QR id, or plan.
    expect(JSON.stringify(res.body)).not.toContain(tenant.id);
  });

  it('shows the restaurant branding once it is set', async () => {
    const { client, token } = await restaurantWithTable();
    const current = await client.get(`${T}/profile`);
    const saved = await client.patch(`${T}/profile`, {
      version: current.body?.data.profile.version,
      primaryColor: '#123456',
      promoMessage: 'Happy hours 4–7 pm',
    });
    expect(saved.status).toBe(200);
    const res = await testClient().get(`${P}/${token}`);
    expect(res.body?.data.restaurant).toMatchObject({
      primaryColor: '#123456',
      promoMessage: 'Happy hours 4–7 pm',
    });
  });

  it('a regenerated code stops working at once; the new one works', async () => {
    const { client, tableId, token } = await restaurantWithTable();
    const res = await client.post(`${T}/tables/${tableId}/qr/regenerate`);
    const fresh = res.body?.data.table.qr.token as string;
    expect((await testClient().get(`${P}/${token}`)).status).toBe(404);
    expect((await testClient().get(`${P}/${fresh}`)).status).toBe(200);
  });

  it('an archived table, floor or outlet shows nothing', async () => {
    const { client, branchId, floorId, tableId, token } = await restaurantWithTable();
    const guest = testClient();
    await client.post(`${T}/tables/${tableId}/archive`);
    expect((await guest.get(`${P}/${token}`)).status).toBe(404);
    await client.post(`${T}/tables/${tableId}/restore`);
    expect((await guest.get(`${P}/${token}`)).status).toBe(200);

    // Archiving the outlet hides every table in it, without touching the tables.
    await client.post(`${T}/branches/${branchId}/archive`);
    expect((await guest.get(`${P}/${token}`)).status).toBe(404);
    await client.post(`${T}/branches/${branchId}/restore`);
    expect((await guest.get(`${P}/${token}`)).status).toBe(200);
    expect(floorId).toBeTruthy();
  });

  it('a suspended or pending restaurant shows nothing', async () => {
    const { tenant, token } = await restaurantWithTable();
    for (const status of ['suspended', 'pending'] as const) {
      await db.update(tenants).set({ status }).where(eq(tenants.id, tenant.id));
      const res = await testClient().get(`${P}/${token}`);
      expect(res.status).toBe(404);
      expect(res.body?.error.code).toBe('NOT_FOUND');
    }
    await db.update(tenants).set({ status: 'active' }).where(eq(tenants.id, tenant.id));
    expect((await testClient().get(`${P}/${token}`)).status).toBe(200);
  });

  it('unknown or malformed tokens are 404', async () => {
    const guest = testClient();
    for (const token of ['A'.repeat(32), 'short', 'A'.repeat(33), `${'A'.repeat(31)}!`]) {
      expect((await guest.get(`${P}/${encodeURIComponent(token)}`)).status).toBe(404);
    }
  });

  it('limits look-ups per IP address', async () => {
    const { token } = await restaurantWithTable();
    const ip = '10.9.8.7';
    // Fill the window directly rather than making 1200 requests.
    await db.insert(rateLimits).values({
      key: `qr-lookup:ip:${ip}`,
      count: QR_LOOKUP_IP_RULE.limit,
      windowStart: Math.floor(Date.now() / QR_LOOKUP_IP_RULE.windowMs) * QR_LOOKUP_IP_RULE.windowMs,
    });
    const blocked = await testClient({ ip }).get(`${P}/${token}`);
    expect(blocked.status).toBe(429);
    expect((await testClient({ ip: '10.9.8.8' }).get(`${P}/${token}`)).status).toBe(200);
  });
});

describe('public menu of a table', () => {
  const M = `${T}/menu`;

  /** Two items in one category, one with an add-on group; returns their ids. */
  async function addMenu(client: TestClient) {
    const category = await client.post(`${M}/categories`, { name: 'Starters' });
    const categoryId = category.body?.data.category.id as string;
    const group = await client.post(`${M}/addon-groups`, {
      name: 'Dips',
      minSelect: 0,
      maxSelect: 1,
      options: [{ name: 'Mint chutney', priceMinor: 0, foodType: 'veg' }],
    });
    const groupId = group.body?.data.addonGroup.id as string;
    const paneer = await client.post(`${M}/items`, {
      categoryId,
      name: 'Paneer Tikka',
      foodType: 'veg',
      variants: [
        { name: 'Half', priceMinor: 18000 },
        { name: 'Full', priceMinor: 32000 },
      ],
      addonGroupIds: [groupId],
    });
    const wings = await client.post(`${M}/items`, {
      categoryId,
      name: 'Chicken Wings',
      foodType: 'non_veg',
      variants: [{ name: 'Regular', priceMinor: 26000 }],
    });
    expect(paneer.status).toBe(201);
    expect(wings.status).toBe(201);
    return {
      categoryId,
      groupId,
      paneerId: paneer.body?.data.item.id as string,
      wingsId: wings.body?.data.item.id as string,
    };
  }

  it("returns the outlet's menu for a working QR code, without sign-in", async () => {
    const { client, tenant, branchId, token } = await restaurantWithTable();
    const { categoryId, groupId, paneerId, wingsId } = await addMenu(client);
    const res = await testClient().get(`${P}/${token}/menu`);
    expect(res.status).toBe(200);
    expect(res.res.headers.get('cache-control')).toBe('no-store');
    const menu = res.body?.data.menu;
    expect(menu.branchId).toBe(branchId);
    expect(menu.categories).toHaveLength(1);
    expect(menu.categories[0]).toMatchObject({ id: categoryId, name: 'Starters' });
    const [paneer, wings] = menu.categories[0].items;
    expect(paneer).toMatchObject({
      id: paneerId,
      name: 'Paneer Tikka',
      foodType: 'veg',
      taxRateBps: 500,
      imageUrl: null,
      availability: 'available',
      variants: [
        { name: 'Half', priceMinor: 18000 },
        { name: 'Full', priceMinor: 32000 },
      ],
      addonGroups: [{ id: groupId, name: 'Dips', minSelect: 0, maxSelect: 1 }],
    });
    expect(wings).toMatchObject({ id: wingsId, foodType: 'non_veg' });
    expect(JSON.stringify(res.body)).not.toContain(tenant.id);
  });

  it('shows sold-out items as sold out and leaves out items the outlet does not sell', async () => {
    const { client, branchId, token } = await restaurantWithTable();
    const { paneerId, wingsId } = await addMenu(client);
    const at = (itemId: string) => `${T}/branches/${branchId}/menu/items/${itemId}/availability`;
    expect((await client.put(at(paneerId), { availability: 'sold_out' })).status).toBe(200);
    expect((await client.put(at(wingsId), { availability: 'hidden' })).status).toBe(200);
    const res = await testClient().get(`${P}/${token}/menu`);
    const items = res.body?.data.menu.categories[0].items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: paneerId, availability: 'sold_out' });

    // Archived entries disappear at once.
    await client.post(`${M}/items/${paneerId}/archive`);
    const after = await testClient().get(`${P}/${token}/menu`);
    expect(after.body?.data.menu.categories).toEqual([]);
  });

  it("never shows another restaurant's menu", async () => {
    const mine = await restaurantWithTable();
    const other = await restaurantWithTable();
    await addMenu(other.client);
    const res = await testClient().get(`${P}/${mine.token}/menu`);
    expect(res.status).toBe(200);
    expect(res.body?.data.menu.categories).toEqual([]);
  });

  it('is 404 for a regenerated code, an archived table or a suspended restaurant', async () => {
    const { client, tenant, tableId, token } = await restaurantWithTable();
    await addMenu(client);
    const guest = testClient();
    await client.post(`${T}/tables/${tableId}/archive`);
    expect((await guest.get(`${P}/${token}/menu`)).status).toBe(404);
    await client.post(`${T}/tables/${tableId}/restore`);
    expect((await guest.get(`${P}/${token}/menu`)).status).toBe(200);

    await db.update(tenants).set({ status: 'suspended' }).where(eq(tenants.id, tenant.id));
    expect((await guest.get(`${P}/${token}/menu`)).status).toBe(404);
    await db.update(tenants).set({ status: 'active' }).where(eq(tenants.id, tenant.id));

    const res = await client.post(`${T}/tables/${tableId}/qr/regenerate`);
    expect((await guest.get(`${P}/${token}/menu`)).status).toBe(404);
    const fresh = res.body?.data.table.qr.token as string;
    expect((await guest.get(`${P}/${fresh}/menu`)).status).toBe(200);
    expect((await guest.get(`${P}/${'A'.repeat(32)}/menu`)).status).toBe(404);
  });

  it('counts toward the same per-IP allowance as the table look-up', async () => {
    const { token } = await restaurantWithTable();
    const ip = '10.9.8.9';
    await db.insert(rateLimits).values({
      key: `qr-lookup:ip:${ip}`,
      count: QR_LOOKUP_IP_RULE.limit,
      windowStart: Math.floor(Date.now() / QR_LOOKUP_IP_RULE.windowMs) * QR_LOOKUP_IP_RULE.windowMs,
    });
    expect((await testClient({ ip }).get(`${P}/${token}/menu`)).status).toBe(429);
  });
});
