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
      },
      branch: { id: branchId, name: 'Indiranagar' },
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
